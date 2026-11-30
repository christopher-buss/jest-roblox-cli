import type { CliOptions, WorkspaceRunOptions } from "../config/resolved-config.ts";
import type { SetupResolverFactory } from "../config/setup-resolver.ts";
import type { ExecuteJobs } from "../executor/executor.ts";
import type { RunProgress } from "../progress/run-progress.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import type { TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import type { RunTypecheck } from "../typecheck/runner.ts";
import type { ChildProcessRunner } from "../utils/child-process.ts";
import type { FileSystem } from "../utils/file-system.ts";
import type { PrepareCoverage } from "./coverage-attach.ts";
import type { LoadedPackage, WorkspacePackage } from "./package-loader.ts";
import type { StreamingAggregatorOnEntry } from "./streaming-aggregator.ts";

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

export interface OpenedWorkspace {
	cacheDirectory: string;
	loaded: Array<LoadedPackage>;
}
