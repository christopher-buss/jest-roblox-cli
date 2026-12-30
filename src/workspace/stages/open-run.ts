import * as path from "node:path";

import type { CliOptions, WorkspaceRunOptions } from "../../config/resolved/resolved-config.ts";
import type { SetupResolverFactory } from "../../config/setup/setup-resolver.ts";
import type { ExecuteJobs } from "../../executor/executor.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { WORK_DIRECTORY } from "../../file-system/work-directory.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { RunProgress } from "../../progress/run-progress.ts";
import { resolvePartialRun } from "../../related/partial-run.ts";
import { runPreflight } from "../../staging/preflight/preflight.ts";
import type { TimingCollector } from "../../timing/orchestration-collector.ts";
import type { TsconfigReader } from "../../tsconfig/tsconfig-mappings.ts";
import type { RunTypecheck } from "../../typecheck/runner.ts";
import type { PrepareCoverage } from "../coverage/coverage-attach.ts";
import type { StreamingAggregatorOnEntry } from "../dispatch/streaming-aggregator.ts";
import type { LoadedPackage, WorkspacePackage } from "../packages/loader.ts";
import { loadWorkspacePackages } from "../packages/loader.ts";
import { resolvePackageContextsAsync } from "../project-contexts.ts";
import { selectWorkspaceTests, type WorkspaceTestSelection } from "./test-selection.ts";

export interface RunWorkspaceOptions {
	childProcess: ChildProcessRunner;
	cli: CliOptions;
	createSetupResolver: SetupResolverFactory;
	cwd: string;
	fileSystem: FileSystem;
	onStreamingResult?: StreamingAggregatorOnEntry | undefined;
	packages: Array<WorkspacePackage>;
	prepareCoverage: PrepareCoverage;
	progress: RunProgress;
	runOptions: WorkspaceRunOptions;
	runProjects: ExecuteJobs;
	runTypecheck: RunTypecheck;
	timing: TimingCollector;
	tsconfigReader: TsconfigReader;
	workspaceRoot: string;
}

interface OpenedWorkspace {
	cacheDirectory: string;
	loaded: Array<LoadedPackage>;
}

const WORKSPACE_CACHE_DIRECTORY = path.join(WORK_DIRECTORY, "workspace");

export type OpenWorkspaceRunOptions = Pick<
	RunWorkspaceOptions,
	| "childProcess"
	| "cli"
	| "createSetupResolver"
	| "cwd"
	| "fileSystem"
	| "packages"
	| "timing"
	| "tsconfigReader"
	| "workspaceRoot"
>;

export interface OpenedWorkspaceRun extends OpenedWorkspace {
	selection: WorkspaceTestSelection;
}

export async function openWorkspaceRunAsync(
	options: OpenWorkspaceRunOptions,
): Promise<OpenedWorkspaceRun | undefined> {
	const opened = openWorkspace(options);
	if (opened === undefined) {
		return undefined;
	}

	return { ...opened, selection: await selectTestsAsync({ ...opened, options }) };
}

function createWorkspaceCacheDirectory(fileSystem: FileSystem, workspaceRoot: string): string {
	const cacheDirectory = path.join(workspaceRoot, WORKSPACE_CACHE_DIRECTORY);
	fileSystem.mkdirSync(cacheDirectory, { recursive: true });
	return cacheDirectory;
}

function openWorkspace({
	cli,
	fileSystem,
	packages,
	workspaceRoot,
}: OpenWorkspaceRunOptions): OpenedWorkspace | undefined {
	const loaded = loadWorkspacePackages({ cli, fileSystem, packages });

	if (
		!runPreflight(
			loaded.map((entry) => entry.descriptor),
			fileSystem,
		)
	) {
		return undefined;
	}

	return { cacheDirectory: createWorkspaceCacheDirectory(fileSystem, workspaceRoot), loaded };
}

async function selectTestsAsync({
	cacheDirectory,
	loaded,
	options,
}: OpenedWorkspace & { options: OpenWorkspaceRunOptions }): Promise<WorkspaceTestSelection> {
	const { childProcess, cli, createSetupResolver, fileSystem, timing, tsconfigReader } = options;
	const contexts = await timing.profileAsync("resolveContexts", async () => {
		return resolvePackageContextsAsync({
			cacheDirectory,
			childProcess,
			createSetupResolver,
			fileSystem,
			loaded,
			tsconfigReader,
		});
	});

	return timing.profile("discoverTests", () => {
		return selectWorkspaceTests({
			cli,
			contexts,
			cwd: options.cwd,
			fileSystem,
			partialRun: resolvePartialRun({
				...options,
				rootDirectory: options.workspaceRoot,
				seams: { childProcess },
			}),
			runnerTiming: timing.enabled,
			timing,
			tsconfigReader,
			workspaceRoot: options.workspaceRoot,
		});
	});
}
