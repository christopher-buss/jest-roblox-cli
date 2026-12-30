import type { ScriptResult } from "@isentinel/roblox-runner";

import { randomUUID } from "node:crypto";
import * as path from "node:path";
import process from "node:process";

import { resolvePlaceFilePath } from "../../config/resolved/resolved-config.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { WORK_DIRECTORY } from "../../file-system/work-directory.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { NOOP_RUN_PROGRESS } from "../../progress/run-progress.ts";
import { describeProjectCount } from "../../progress/stages.ts";
import { VERSION } from "../../version.ts";
import type { BackendOf, BackendResult, DispatchBase, ParallelOption } from "../interface.ts";
import { dispatchJobsAsync, type TaskRequest } from "../open/cloud/dispatch/dispatch.ts";
import { resolveBootTimeout } from "../studio/boot-timeout.ts";
import { launchEnvironment } from "../studio/cli/cli.ts";
import { configuredStudioPath, discoverStudioPath } from "../studio/discovery.ts";
import { watchStudioInterrupt } from "../studio/interrupt.ts";
import { raceLimitsAsync, settlesWithinAsync } from "./deadline.ts";
import {
	type HeadlessStudio,
	launchHeadlessStudio,
	studioError,
	studioMcpPath,
} from "./headless-studio.ts";
import { connectMcpAsync, type McpClient } from "./mcp-client.ts";
import { waitForStudioAsync } from "./registration.ts";
import { executeTestScriptAsync } from "./result-script.ts";

const WORK_SUBDIRECTORY = "studio-mcp";
const RUN_ID_LENGTH = 8;
const EXECUTE_LUAU_MAX_MS = 900_000;
const STUDIO_EXIT_GRACE_MS = 5000;

/** What one studio-mcp run dispatches. */
export interface StudioMcpDispatch extends DispatchBase {
	/** Headless Studio place count, or `"auto"` to size it from the jobs. */
	parallel: ParallelOption;
}

export interface StudioMcpBackendOptions {
	readonly childProcess: ChildProcessRunner;
	readonly environment?: NodeJS.ProcessEnv;
	readonly fileSystem: FileSystem;
	readonly generateId?: () => string;
	readonly isAutoSelected: boolean;
	readonly platform: NodeJS.Platform;
	readonly studioPath: string | undefined;
}

const HOST_DEFAULTS = {
	environment: process.env,
	generateId: randomUUID,
};

interface RunContext {
	readonly client: McpClient;
	readonly placeFile: string;
	readonly runId: string;
	readonly signal: AbortSignal;
	readonly studioPath: string;
	readonly studios: Array<HeadlessStudio>;
	readonly workDirectory: string;
}

interface Shard {
	readonly context: RunContext;
	readonly index: number;
}

interface Bucket {
	readonly client: McpClient;
	readonly studio: HeadlessStudio;
	readonly studioId: string;
	readonly task: TaskRequest;
}

export class StudioMcpBackend implements BackendOf<"studio-mcp", StudioMcpDispatch> {
	private readonly bootWindowMs: number;
	private readonly options: Required<StudioMcpBackendOptions>;

	public readonly kind = "studio-mcp";

	constructor(options: StudioMcpBackendOptions) {
		const resolved = { ...HOST_DEFAULTS, ...options };
		this.options = {
			...resolved,
			environment: launchEnvironment(resolved.environment, resolved.platform),
		};
		this.bootWindowMs = resolveBootTimeout(this.options.environment);
	}

	public async runTestsAsync(request: StudioMcpDispatch): Promise<BackendResult> {
		const { fileSystem, platform } = this.options;
		const studioPath = this.findStudio();
		const run = new AbortController();
		const stopWatchingInterrupt = watchStudioInterrupt((signal) => {
			run.abort(new Error(`studio-mcp: the run was interrupted (${signal}).`));
		});
		const studios: Array<HeadlessStudio> = [];
		let client: McpClient | undefined;
		let hasPassed = false;
		try {
			client = await this.connectAsync(studioMcpPath(studioPath, platform), run.signal);
			const context = this.runContext(request, {
				client,
				signal: run.signal,
				studioPath,
				studios,
			});
			const result = await raceLimitsAsync(this.dispatchAsync(request, context), {
				signal: run.signal,
			});
			hasPassed = true;
			return result;
		} finally {
			stopWatchingInterrupt();
			run.abort();
			await tearDownAsync({ client, fileSystem, hasPassed, studios });
		}
	}

	private async connectAsync(mcpPath: string, signal: AbortSignal): Promise<McpClient> {
		const child = this.options.childProcess.spawn(mcpPath, ["--stdio"], {
			env: this.options.environment,
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		child.stderr.resume();
		return connectMcpAsync({
			child,
			clientVersion: VERSION,
			signal,
			timeoutMs: this.bootWindowMs,
		});
	}

	private async dispatchAsync(
		{ parallel, ...request }: StudioMcpDispatch,
		context: RunContext,
	): Promise<BackendResult> {
		const progress = request.progress ?? NOOP_RUN_PROGRESS;
		let shardCount = 0;
		const done = progress.begin("tests", describeProjectCount(request.jobs.length));
		const executionStart = Date.now();
		const { slots, ...outcome } = await dispatchJobsAsync({
			...request,
			executeAsync: async (task) => {
				const index = shardCount;
				shardCount += 1;
				return this.runShardAsync({ context, index }, task);
			},
			sharding: { kind: "static", parallel },
		});
		done();
		return { ...outcome, timing: { executionMs: Date.now() - executionStart, slots } };
	}

	private findStudio(): string {
		const { environment, fileSystem, platform } = this.options;
		return discoverStudioPath({
			environment,
			fileSystem,
			override: configuredStudioPath(this.options.studioPath, environment),
			platform,
		});
	}

	private launchStudio({ context, index }: Shard): HeadlessStudio {
		return launchHeadlessStudio({
			childProcess: this.options.childProcess,
			environment: this.options.environment,
			fileSystem: this.options.fileSystem,
			placeFile: context.placeFile,
			platform: this.options.platform,
			stem: `${path.parse(context.placeFile).name}-${context.runId}-${String(index)}`,
			studioPath: context.studioPath,
			workDirectory: context.workDirectory,
		});
	}

	private runContext(
		request: DispatchBase,
		run: Pick<RunContext, "client" | "signal" | "studioPath" | "studios">,
	): RunContext {
		return {
			...run,
			placeFile: resolvePlaceFilePath(request.runSettings),
			runId: this.options.generateId().slice(0, RUN_ID_LENGTH),
			workDirectory: path.join(
				path.resolve(request.runSettings.rootDir),
				WORK_DIRECTORY,
				WORK_SUBDIRECTORY,
			),
		};
	}

	private async runShardAsync(shard: Shard, task: TaskRequest): Promise<ScriptResult> {
		const { client, signal, studios } = shard.context;
		const studio = this.launchStudio(shard);
		studios.push(studio);
		const studioId = await waitForStudioAsync({
			bootWindowMs: this.bootWindowMs,
			client,
			isAutoSelected: this.options.isAutoSelected,
			signal,
			studio,
		});
		const start = Date.now();
		const outputs = await runBucketAsync({ client, studio, studioId, task });
		// Stryker disable next-line ArithmeticOperator: static bucket dispatch reads only the outputs
		const durationMs = Date.now() - start;
		await settlesWithinAsync(
			client
				.callToolAsync("close_place", { studio_id: studioId })
				.then(async () => studio.ended),
			STUDIO_EXIT_GRACE_MS,
		);
		return { durationMs, outputs };
	}
}

async function runBucketAsync({ client, studio, studioId, task }: Bucket): Promise<Array<string>> {
	const timeoutMs = Math.min(task.timeout, EXECUTE_LUAU_MAX_MS);
	const outputs = executeTestScriptAsync({
		execute: async (code) => client.executeLuauAsync({ code, studioId, timeoutMs }),
		script: task.script,
	});
	const exited = studio.ended.then(() => {
		throw studioError(studio, `${String(studio.stopReason())} during its tests.`);
	});
	return raceLimitsAsync(Promise.race([outputs, exited]), {
		timeout: {
			error: () => {
				return studioError(
					studio,
					`did not finish its tests within the ${String(timeoutMs)} ms timeout.`,
				);
			},
			ms: timeoutMs,
		},
	});
}

async function tearDownAsync({
	client,
	fileSystem,
	hasPassed,
	studios,
}: {
	client: McpClient | undefined;
	fileSystem: FileSystem;
	hasPassed: boolean;
	studios: ReadonlyArray<HeadlessStudio>;
}): Promise<void> {
	for (const studio of studios) {
		studio.kill();
	}

	await settlesWithinAsync(
		Promise.all(studios.map(async ({ ended }) => ended)),
		STUDIO_EXIT_GRACE_MS,
	);
	await client?.closeAsync();
	for (const studio of studios) {
		if (studio.stopReason() === undefined) {
			continue;
		}

		fileSystem.rmSync(studio.placeCopy, { force: true });
		if (hasPassed) {
			fileSystem.rmSync(studio.logPath, { force: true });
		}
	}
}
