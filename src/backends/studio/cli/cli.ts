import { randomUUID } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import type { Except } from "type-fest";
import type { WebSocketServer } from "ws";

import { resolvePlaceFilePath } from "../../../config/resolved-config.ts";
import type { RunProgress } from "../../../progress/run-progress.ts";
import { NOOP_RUN_PROGRESS } from "../../../progress/run-progress.ts";
import { describeProjectCount } from "../../../progress/stages.ts";
import type { ChildProcessRunner } from "../../../utils/child-process.ts";
import type { FileSystem } from "../../../utils/file-system.ts";
import { WORK_DIRECTORY } from "../../../utils/work-directory.ts";
import type { BackendOf, BackendResult, RunSettings } from "../../interface.ts";
import {
	resolveVmHostCount,
	type RunPayloadRequest,
	type StudioDispatch,
} from "../../plugin-payload.ts";
import type { ManagedPluginInstall, RunnerPluginInstallOptions } from "../../runner-plugin.ts";
import { installRunnerPluginAsync } from "../../runner-plugin.ts";
import type { WebSocketServerFactory } from "../../web-socket-server-factory.ts";
import { nodeWebSocketServerFactory } from "../../web-socket-server-factory.ts";
import { configuredStudioHome, configuredStudioPath, discoverStudioPath } from "../discovery.ts";
import { BOOT_TIMEOUT_ENV, DEFAULT_BOOT_WATCH_MS, signInGateWaitMs } from "./boot-watch.ts";
import {
	buildStudioArgs,
	type RunPlace,
	studioBootstrapFile,
	studioOutputFile,
} from "./bootstrap.ts";
import type { StudioCliLauncher, StudioCliProcess } from "./cli-types.ts";
import type { ResultDeadline } from "./deadlines.ts";
import {
	hardTeardown,
	launchStudioProcess,
	resolveHiddenDesktop,
	startGracefulTeardown,
} from "./process.ts";
import { buildBackendResult, serverPortAsync, waitForResultAsync } from "./result-wait.ts";
import { acquireSignInGateAsync, type ReleaseSignInGate } from "./sign-in-gate.ts";
import { studioLogDirectory, type StudioLogSearch } from "./studio-log.ts";

const GRACEFUL_SHUTDOWN_CAP_MS = 15_000;
const WORK_DIR = path.join(WORK_DIRECTORY, "studio-cli");

export interface StudioCliOptions {
	acquireSignInGateAsync?: typeof acquireSignInGateAsync | undefined;
	bootTimeout?: number | undefined;
	childProcess: ChildProcessRunner;
	discover?: ((override: string | undefined) => string) | undefined;
	environment?: NodeJS.ProcessEnv | undefined;
	fileSystem: FileSystem;
	gracefulShutdownTimeout?: number | undefined;
	headed?: boolean | undefined;
	hiddenDesktop?: boolean | undefined;
	installPluginAsync?:
		| ((workDirectory: string) => Promise<ManagedPluginInstall | undefined>)
		| undefined;
	launch?: StudioCliLauncher | undefined;
	platform?: NodeJS.Platform | undefined;
	pluginsDirectory?: string | undefined;
	studioPath?: string | undefined;
	webSocketServerFactory?: undefined | WebSocketServerFactory;
}

interface StudioCliDispatch {
	jobs: StudioDispatch["jobs"];
	place: RunPlace;
	plugin: ManagedPluginInstall | undefined;
	progress: RunProgress;
	runRequest: Except<RunPayloadRequest, "jobs" | "runtimeStubs">;
	server: WebSocketServer;
	studioPath: string;
}

interface StudioCliSession {
	child?: StudioCliProcess | undefined;
	releaseSignInGate?: ReleaseSignInGate;
	wasGracefulTeardownStarted: boolean;
}

export class StudioCliBackend implements BackendOf<"studio-cli", StudioDispatch> {
	private readonly acquireSignInGateAsync: typeof acquireSignInGateAsync;
	private readonly bootTimeout: number;
	private readonly childProcess: ChildProcessRunner;
	private readonly discover: (override: string | undefined) => string;
	private readonly environment: NodeJS.ProcessEnv;
	private readonly fileSystem: FileSystem;
	private readonly gracefulShutdownTimeout: number;
	private readonly headed: boolean;
	private readonly hiddenDesktop: boolean;
	private readonly installPluginAsync: (
		workDirectory: string,
	) => Promise<ManagedPluginInstall | undefined>;
	private readonly launch: StudioCliLauncher;
	private readonly platform: NodeJS.Platform;
	private readonly studioPath: string | undefined;
	private readonly webSocketServerFactory: WebSocketServerFactory;

	public readonly kind = "studio-cli" as const;

	constructor(options: StudioCliOptions) {
		this.bootTimeout = options.bootTimeout ?? resolveBootTimeout();
		const { fileSystem } = options;
		this.discover =
			options.discover ??
			((override) => {
				return discoverStudioPath({ fileSystem, override: configuredStudioPath(override) });
			});
		this.childProcess = options.childProcess;
		this.fileSystem = fileSystem;
		this.gracefulShutdownTimeout = options.gracefulShutdownTimeout ?? GRACEFUL_SHUTDOWN_CAP_MS;
		this.headed = options.headed ?? false;
		this.platform = options.platform ?? process.platform;
		this.environment = launchEnvironment(options.environment ?? process.env, this.platform);
		this.hiddenDesktop = resolveHiddenDesktop({ ...options, platform: this.platform });
		this.installPluginAsync =
			options.installPluginAsync ??
			installPluginInto({
				childProcess: this.childProcess,
				environment: this.environment,
				fileSystem,
				platform: this.platform,
				pluginsDirectory: options.pluginsDirectory,
			});
		this.launch = options.launch ?? launchStudioProcess;
		this.acquireSignInGateAsync = options.acquireSignInGateAsync ?? acquireSignInGateAsync;
		this.studioPath = options.studioPath;
		this.webSocketServerFactory = options.webSocketServerFactory ?? nodeWebSocketServerFactory;
	}

	public async runTestsAsync({
		bail,
		jobs,
		progress = NOOP_RUN_PROGRESS,
		runSettings,
		vmParallel,
		workspace,
	}: StudioDispatch): Promise<BackendResult> {
		const place = this.prepareRunPlace(runSettings);
		const studioPath = this.discover(this.studioPath);
		const plugin = await this.installPluginAsync(place.workDirectory);
		const server = this.webSocketServerFactory({ host: "127.0.0.1", port: 0 });
		const session: StudioCliSession = { wasGracefulTeardownStarted: false };
		try {
			return await this.dispatchRunAsync(session, {
				jobs,
				place,
				plugin,
				progress,
				runRequest: { bail, runBudgetMs: runSettings.timeout, vmParallel, workspace },
				server,
				studioPath,
			});
		} finally {
			try {
				if (!session.wasGracefulTeardownStarted) {
					await hardTeardown(session.child, server);
				}
			} finally {
				session.releaseSignInGate?.();
			}
		}
	}

	private async dispatchRunAsync(
		session: StudioCliSession,
		dispatch: StudioCliDispatch,
	): Promise<BackendResult> {
		const { jobs, place, plugin, progress, runRequest, server, studioPath } = dispatch;
		const { args, deadline, requestId } = await this.prepareLaunchAsync(session, dispatch);
		const done = progress.begin("tests", describeProjectCount(jobs.length));
		const executionStart = Date.now();
		const child = this.launchStudio({ args, placeFile: place.placeFile, studioPath });
		session.child = child;
		const channel = { child, fileSystem: this.fileSystem, pluginKey: plugin?.key, server };
		const studioLog = this.studioLogOf(place.workDirectory, executionStart);
		const message = await waitForResultAsync({
			...channel,
			deadline: { ...deadline, studioLog },
			requestId,
		});

		done();
		startGracefulTeardown({ child, graceCapMs: this.gracefulShutdownTimeout, server });
		session.wasGracefulTeardownStarted = true;

		return buildBackendResult(message, {
			jobs,
			manualPlugins: plugin?.manualPlugins ?? [],
			timing: {
				executionMs: Date.now() - executionStart,
				slots: resolveVmHostCount(runRequest.vmParallel, jobs.length) ?? 1,
			},
		});
	}

	private launchStudio({
		args,
		placeFile,
		studioPath,
	}: {
		readonly args: Array<string>;
		readonly placeFile: string;
		readonly studioPath: string;
	}): StudioCliProcess {
		return this.launch({
			args,
			childProcess: this.childProcess,
			environment: this.environment,
			fileSystem: this.fileSystem,
			headed: this.headed,
			hiddenDesktop: this.hiddenDesktop,
			placeFile,
			platform: this.platform,
			studioPath,
		});
	}

	private async prepareLaunchAsync(
		session: StudioCliSession,
		{ jobs, place, plugin, runRequest, server }: StudioCliDispatch,
	): Promise<{
		args: Array<string>;
		deadline: Except<ResultDeadline, "studioLog">;
		requestId: string;
	}> {
		const requestId = randomUUID();
		const port = await serverPortAsync(server);
		const release = await this.acquireSignInGateAsync({
			maxWaitMs: signInGateWaitMs({
				bootTimeout: this.bootTimeout,
				gracefulShutdownTimeout: this.gracefulShutdownTimeout,
			}),
		});
		if (release instanceof Error) {
			throw release;
		}

		session.releaseSignInGate = release;
		const args = buildStudioArgs({
			...place,
			...runRequest,
			fileSystem: this.fileSystem,
			jobs,
			pluginKey: plugin?.key,
			port,
			requestId,
		});
		const deadline = {
			bootTimeout: this.bootTimeout,
			onStarted: release,
			outputFile: studioOutputFile(place.workDirectory),
			timeout: runRequest.runBudgetMs,
		} satisfies Except<ResultDeadline, "studioLog">;
		return { args, deadline, requestId };
	}

	private prepareRunPlace(runSettings: RunSettings): RunPlace {
		const workDirectory = path.join(path.resolve(runSettings.rootDir), WORK_DIR);
		this.fileSystem.mkdirSync(workDirectory, { recursive: true });
		return { placeFile: resolvePlaceFilePath(runSettings), workDirectory };
	}

	private studioLogOf(workDirectory: string, launchedAtMs: number): StudioLogSearch {
		return {
			directory: studioLogDirectory({
				environment: this.environment,
				platform: this.platform,
			}),
			launchedAtMs,
			runScriptFile: studioBootstrapFile(workDirectory),
		};
	}
}

function resolveBootTimeout(): number {
	const raw = process.env[BOOT_TIMEOUT_ENV];
	if (raw === undefined || raw === "") {
		return DEFAULT_BOOT_WATCH_MS;
	}

	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed <= 0) {
		throw new Error(
			`${BOOT_TIMEOUT_ENV} must be a positive integer of milliseconds, got "${raw}".`,
		);
	}

	return parsed;
}

function launchEnvironment(
	environment: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
	const studioHome = configuredStudioHome({ environment, platform });
	return studioHome === undefined
		? environment
		: { ...environment, CFFIXED_USER_HOME: studioHome };
}

function installPluginInto(
	install: Except<RunnerPluginInstallOptions, "workDirectory">,
): (workDirectory: string) => Promise<ManagedPluginInstall | undefined> {
	return async (workDirectory) => installRunnerPluginAsync({ ...install, workDirectory });
}
