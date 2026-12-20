import type { ScriptResult } from "@isentinel/roblox-runner";

import { randomUUID } from "node:crypto";
import * as path from "node:path";
import process from "node:process";

import { resolvePlaceFilePath } from "../../config/resolved-config.ts";
import { NOOP_RUN_PROGRESS } from "../../progress/run-progress.ts";
import { describeProjectCount } from "../../progress/stages.ts";
import type { ChildProcessRunner } from "../../utils/child-process.ts";
import type { FileSystem } from "../../utils/file-system.ts";
import { WORK_DIRECTORY } from "../../utils/work-directory.ts";
import { VERSION } from "../../version.ts";
import type { BackendOf, BackendResult, DispatchBase, ParallelOption } from "../interface.ts";
import { dispatchJobsAsync, type TaskRequest } from "../open/cloud/dispatch.ts";
import { DEFAULT_BOOT_WATCH_MS } from "../studio/cli/boot-watch.ts";
import { configuredStudioPath, discoverStudioPath } from "../studio/discovery.ts";
import { launchHeadlessStudio, studioMcpPath } from "./headless-studio.ts";
import { connectMcpAsync, type McpClient } from "./mcp-client.ts";
import { waitForStudioAsync } from "./registration.ts";
import { executeTestScriptAsync } from "./result-script.ts";

const WORK_SUBDIRECTORY = "studio-mcp";
const RUN_ID_LENGTH = 8;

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
	readonly platform?: NodeJS.Platform;
	readonly studioPath: string | undefined;
}

const HOST_DEFAULTS = {
	environment: process.env,
	generateId: randomUUID,
	platform: process.platform,
};

interface RunContext {
	readonly client: McpClient;
	readonly placeFile: string;
	readonly runId: string;
	readonly studioPath: string;
	readonly workDirectory: string;
}

interface Shard {
	readonly context: RunContext;
	readonly index: number;
}

export class StudioMcpBackend implements BackendOf<"studio-mcp", StudioMcpDispatch> {
	private readonly options: Required<StudioMcpBackendOptions>;

	public readonly kind = "studio-mcp";

	constructor(options: StudioMcpBackendOptions) {
		this.options = { ...HOST_DEFAULTS, ...options };
	}

	public async runTestsAsync(request: StudioMcpDispatch): Promise<BackendResult> {
		const { environment, fileSystem, generateId, platform } = this.options;
		const studioPath = discoverStudioPath({
			environment,
			fileSystem,
			override: configuredStudioPath(this.options.studioPath, environment),
			platform,
		});
		const client = await this.connectAsync(studioMcpPath(studioPath, platform));
		try {
			return await this.dispatchAsync(request, {
				client,
				placeFile: resolvePlaceFilePath(request.runSettings),
				runId: generateId().slice(0, RUN_ID_LENGTH),
				studioPath,
				workDirectory: path.join(
					path.resolve(request.runSettings.rootDir),
					WORK_DIRECTORY,
					WORK_SUBDIRECTORY,
				),
			});
		} finally {
			await client.closeAsync();
		}
	}

	private async connectAsync(mcpPath: string): Promise<McpClient> {
		const child = this.options.childProcess.spawn(mcpPath, ["--stdio"], {
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		child.stderr.resume();
		return connectMcpAsync({ child, clientVersion: VERSION });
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

	private async runShardAsync(shard: Shard, task: TaskRequest): Promise<ScriptResult> {
		const { client } = shard.context;
		const studioId = await this.startStudioAsync(shard);
		const start = Date.now();
		let outputs: Array<string>;
		try {
			outputs = await executeTestScriptAsync({
				execute: async (code) => {
					return client.executeLuauAsync({ code, studioId, timeoutMs: task.timeout });
				},
				script: task.script,
			});
		} catch (err) {
			await Promise.allSettled([
				client.callToolAsync("close_place", { studio_id: studioId }),
			]);
			throw err;
		}

		// Stryker disable next-line ArithmeticOperator: static bucket dispatch reads only the outputs
		const durationMs = Date.now() - start;
		await client.callToolAsync("close_place", { studio_id: studioId });
		return { durationMs, outputs };
	}

	private async startStudioAsync({ context, index }: Shard): Promise<string> {
		const studio = launchHeadlessStudio({
			childProcess: this.options.childProcess,
			fileSystem: this.options.fileSystem,
			placeFile: context.placeFile,
			stem: `${path.parse(context.placeFile).name}-${context.runId}-${String(index)}`,
			studioPath: context.studioPath,
			workDirectory: context.workDirectory,
		});
		return waitForStudioAsync({
			bootWindowMs: DEFAULT_BOOT_WATCH_MS,
			client: context.client,
			studio,
		});
	}
}
