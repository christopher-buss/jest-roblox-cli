import { randomUUID } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import type { Except } from "type-fest";
import type { WebSocketServer } from "ws";

import type { StudioHostMode } from "../../../config/config-types.ts";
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
import { resolveBootTimeout } from "../boot-timeout.ts";
import { configuredStudioHome, configuredStudioPath, discoverStudioPath } from "../discovery.ts";
import { signInGateWaitMs } from "./boot-watch.ts";
import {
	buildStudioArgs,
	type RunPlace,
	studioBootstrapFile,
	studioOutputFile,
} from "./bootstrap.ts";
import type { StudioCliLauncher, StudioCliProcess, StudioRunLauncher } from "./cli-types.ts";
import type { ResultDeadline } from "./deadlines.ts";
import { type StudioHostConnector, studioHostConnector } from "./host-launcher.ts";
import {
	hardTeardown,
	launchStudioProcess,
	resolveHiddenDesktop,
	startGracefulTeardown,
} from "./process.ts";
import { buildBackendResult, serverPortAsync, waitForResultAsync } from "./result-wait.ts";
import { type RunLauncherOpener, runLauncherOpener } from "./run-launcher.ts";
import { acquireSignInGateAsync, type ReleaseSignInGate } from "./sign-in-gate.ts";
import { studioLogDirectory, type StudioLogSearch } from "./studio-log.ts";

const GRACEFUL_SHUTDOWN_CAP_MS = 15_000;
const WORK_DIR = path.join(WORK_DIRECTORY, "studio-cli");

export interface StudioCliOptions {
	acquireSignInGateAsync?: typeof acquireSignInGateAsync | undefined;
	bootTimeout?: number | undefined;
	childProcess: ChildProcessRunner;
	connectStudioHostAsync?: StudioHostConnector | undefined;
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
	studioHost?: StudioHostMode | undefined;
	studioPath?: string | undefined;
	webSocketServerFactory?: undefined | WebSocketServerFactory;
}

interface StudioCliDispatch {
	jobs: StudioDispatch["jobs"];
	launch: StudioRunLauncher;
	place: RunPlace;
	plugin: ManagedPluginInstall | undefined;
	progress: RunProgress;
	runRequest: Except<RunPayloadRequest, "jobs" | "runtimeStubs">;
	server: WebSocketServer;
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
	private readonly environment: NodeJS.ProcessEnv;
	private readonly fileSystem: FileSystem;
	private readonly gracefulShutdownTimeout: number;
	private readonly headed: boolean;
	private readonly hiddenDesktop: boolean;
	private readonly openLauncherAsync: RunLauncherOpener;
	private readonly platform: NodeJS.Platform;
	private readonly webSocketServerFactory: WebSocketServerFactory;

	public readonly kind = "studio-cli" as const;

	constructor(options: StudioCliOptions) {
		this.bootTimeout = options.bootTimeout ?? resolveBootTimeout(process.env);
		const { fileSystem } = options;
		this.childProcess = options.childProcess;
		this.fileSystem = fileSystem;
		this.gracefulShutdownTimeout = options.gracefulShutdownTimeout ?? GRACEFUL_SHUTDOWN_CAP_MS;
		this.headed = options.headed ?? false;
		this.platform = options.platform ?? process.platform;
		this.environment = launchEnvironment(options.environment ?? process.env, this.platform);
		this.hiddenDesktop = resolveHiddenDesktop({ ...options, platform: this.platform });
		this.openLauncherAsync = this.launcherOpener(options);
		this.acquireSignInGateAsync = options.acquireSignInGateAsync ?? acquireSignInGateAsync;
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
		const launcher = await this.openLauncherAsync(place.workDirectory);
		const server = this.webSocketServerFactory({ host: "127.0.0.1", port: 0 });
		const session: StudioCliSession = { wasGracefulTeardownStarted: false };
		try {
			return await this.dispatchRunAsync(session, {
				jobs,
				launch: launcher.launch,
				place,
				plugin: await launcher.installPluginAsync(),
				progress,
				runRequest: { bail, runBudgetMs: runSettings.timeout, vmParallel, workspace },
				server,
			});
		} finally {
			try {
				if (!session.wasGracefulTeardownStarted) {
					await hardTeardown(session.child, server);
				}
			} finally {
				session.releaseSignInGate?.();
				launcher.close();
			}
		}
	}

	private async dispatchRunAsync(
		session: StudioCliSession,
		dispatch: StudioCliDispatch,
	): Promise<BackendResult> {
		const { jobs, launch, place, plugin, progress, runRequest, server } = dispatch;
		const { args, deadline, requestId } = await this.prepareLaunchAsync(session, dispatch);
		const done = progress.begin("tests", describeProjectCount(jobs.length));
		const executionStart = Date.now();
		const child = this.launchStudio({ args, launch, place });
		session.child = child;
		const channel = { child, fileSystem: this.fileSystem, pluginKey: plugin?.key, server };
		const studioLog = this.studioLogOf({
			child,
			launchedAtMs: executionStart,
			workDirectory: place.workDirectory,
		});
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

	private launcherOpener(options: StudioCliOptions): RunLauncherOpener {
		const { fileSystem } = options;
		const machine = {
			childProcess: this.childProcess,
			environment: this.environment,
			fileSystem,
			platform: this.platform,
		};
		return runLauncherOpener({
			connectStudioHostAsync:
				options.connectStudioHostAsync ??
				studioHostConnector({
					...machine,
					closeTimeoutMs: this.gracefulShutdownTimeout,
					mode: options.studioHost,
					replyTimeoutMs: this.bootTimeout,
				}),
			discover: () => (options.discover ?? discoverWith(fileSystem))(options.studioPath),
			installPluginAsync:
				options.installPluginAsync ??
				installPluginInto({ ...machine, pluginsDirectory: options.pluginsDirectory }),
			launch: options.launch ?? launchStudioProcess,
		});
	}

	private launchStudio({
		args,
		launch,
		place,
	}: {
		readonly args: Array<string>;
		readonly launch: StudioRunLauncher;
		readonly place: RunPlace;
	}): StudioCliProcess {
		return launch({
			args,
			childProcess: this.childProcess,
			environment: this.environment,
			fileSystem: this.fileSystem,
			headed: this.headed,
			hiddenDesktop: this.hiddenDesktop,
			outputFile: studioOutputFile(place.workDirectory),
			placeFile: place.placeFile,
			platform: this.platform,
			runScriptFile: studioBootstrapFile(place.workDirectory),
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

	private studioLogOf({
		child,
		launchedAtMs,
		workDirectory,
	}: {
		readonly child: StudioCliProcess;
		readonly launchedAtMs: number;
		readonly workDirectory: string;
	}): StudioLogSearch {
		return {
			directory:
				child.studioLogDirectory ??
				studioLogDirectory({ environment: this.environment, platform: this.platform }),
			launchedAtMs,
			runScriptFile: studioBootstrapFile(workDirectory),
		};
	}
}

export function launchEnvironment(
	environment: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
	const studioHome = configuredStudioHome({ environment, platform });
	return studioHome === undefined
		? environment
		: { ...environment, CFFIXED_USER_HOME: studioHome };
}

function discoverWith(fileSystem: FileSystem): (override: string | undefined) => string {
	return (override) => {
		return discoverStudioPath({ fileSystem, override: configuredStudioPath(override) });
	};
}

function installPluginInto(
	install: Except<RunnerPluginInstallOptions, "workDirectory">,
): (workDirectory: string) => Promise<ManagedPluginInstall | undefined> {
	return async (workDirectory) => installRunnerPluginAsync({ ...install, workDirectory });
}
