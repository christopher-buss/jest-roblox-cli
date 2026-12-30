import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { RawCoverageData } from "../coverage-data/raw/raw-coverage.ts";
import type { GapRecord } from "../gaps/gaps.ts";
import type { HostTimeRecord } from "../host-time/host-timing.ts";
import type { RunProgress } from "../progress/run-progress.ts";
import type { PerTestCoverageEntry } from "../protocol/coverage.ts";
import type { EnvelopeEntry } from "../protocol/envelope.ts";
import type { SnapshotWrites } from "../protocol/runner/runner-fields.ts";
import type { JestArgv } from "../runner-payload/jest-argv.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import type { FileInterval, WorkItemTiming } from "../types/timing-types.ts";

/** A shard request: a session count, `"auto"`, or unset for one session. */
export type ParallelOption = "auto" | number | undefined;

/** Settings that hold for the whole run, not per job. */
export type RunSettings = Pick<
	ResolvedConfig,
	"bootProbeTimeout" | "placeFile" | "rootDir" | "timeout" | "uploadCache"
>;

/** One project the backend must run. */
export interface ProjectJob {
	/** The argv the runner runs the project with. */
	argv: JestArgv;
	/** Color for the project label in the reporter. */
	displayColor?: string | undefined;
	/** Name that labels the project's results. */
	displayName: string;
	/** Workspace-mode npm package that owns this project. */
	pkg?: string | undefined;
	/** Studio-only DataModel paths that get a runtime `jest.config` stub. */
	runtimeInjectionPaths?: Array<string> | undefined;
	/**
	 * Paths of the selected test files in the DataModel, in source file order.
	 */
	runtimeTestPaths?: Array<string> | undefined;
	/** Test files to run for the project. */
	testFiles: Array<string>;
}

/** What every backend's dispatch request carries. */
export interface DispatchBase {
	/** Projects to run, in order. */
	jobs: NonEmptyArray<ProjectJob>;
	/** Receives the stages only the backend can see. */
	progress?: RunProgress | undefined;
	/** Run-wide settings, the same for every job. */
	runSettings: RunSettings;
}

/** Time the backend spent on the run. */
export interface BackendTiming {
	/** Time spent in execution, in milliseconds. */
	executionMs: number;
	/** Maximum number of work items the backend could run concurrently. */
	slots?: number | undefined;
	/** Time spent uploading the place, in milliseconds. */
	uploadMs?: number | undefined;
}

export interface ProjectBackendResult {
	blockedNotice?: string | undefined;
	coverageData?: RawCoverageData | undefined;
	gameOutput?: string | undefined;
	gameOutputScope?: "batch" | undefined;
	perTestCoverage?: Array<PerTestCoverageEntry> | undefined;
	result: JestResult;
	setupMs?: number | undefined;
	snapshotWrites?: SnapshotWrites | undefined;
}

/** One envelope entry as the backend received it, before parsing. */
export interface RawBackendEntry {
	/** Line the run writes after the Blocked summary. */
	blockedNotice?: string | undefined;
	/** Envelope entry as the task returned it. */
	entry: EnvelopeEntry;
	/** Game output to use when the entry carries none. */
	fallbackGameOutput?: string | undefined;
	/**
	 * Present when the entry answers one File Group of a project.
	 */
	fileGroup?:
		| undefined
		| {
				/** Number of test files assigned to this group. */
				testFileCount: number;
		  };
	/** Carried from the envelope; see {@link ProjectBackendResult}. */
	gameOutputScope?: "batch" | undefined;
	/** Emulation gaps the entry raised. */
	gaps?: GapRecord | undefined;
	/** Host time measured at file and test boundaries. */
	hostTime?: HostTimeRecord | undefined;
	/** Index of the job the entry answers. */
	jobIndex: number;
	/** Timing data supplied by the backend, when available. */
	timing?:
		| undefined
		| {
				/** Complete file intervals on the shared batch clock. */
				fileIntervals: ReadonlyArray<FileInterval>;
				/** The entry represents one File Group. */
				kind: "file-group";
		  }
		| {
				/** Timing samples collected for the individual work items. */
				items: ReadonlyArray<WorkItemTiming>;
				/** The entry combines several work items. */
				kind: "work-items";
		  };
}

/** Raw output of one backend run. */
export interface BackendResult {
	/**
	 * A task stopped under `--bail`, so the jobs it never reached have no
	 * entry.
	 */
	bailed?: boolean | undefined;
	/** Raw entries for the jobs that ran, in any order. */
	rawResults: Array<RawBackendEntry>;
	/** Job indexes of the accepted entries from each Open Cloud task. */
	taskJobs?: ReadonlyArray<ReadonlyArray<number>> | undefined;
	/** Time the backend spent on the run. */
	timing: BackendTiming;
}

/** Backend that runs the tests. */
export type BackendKind = "open-cloud" | "r-engine" | "studio" | "studio-cli" | "studio-mcp";

/**
 * Runs test jobs in one execution environment, from its own request type.
 * @template Kind - Which backend this is.
 * @template Request - The dispatch request the backend takes.
 */
export interface BackendOf<Kind extends BackendKind, Request extends DispatchBase> {
	/** Releases resources the backend holds. */
	closeAsync?(): Promise<void> | void;
	/** Which backend this is; picks the request type. */
	readonly kind: Kind;
	/**
	 * Runs the jobs and collects their raw results.
	 * @param request - Jobs and run settings.
	 * @returns Raw entries and timing of the run.
	 */
	runTestsAsync(request: Request): Promise<BackendResult>;
}

/**
 * An array with at least one element.
 * @template T - Element type.
 */
type NonEmptyArray<T> = [T, ...Array<T>];

export function isShardedParallel(parallel: ParallelOption): parallel is "auto" | number {
	return parallel === "auto" || (typeof parallel === "number" && parallel > 1);
}

export function pickRunSettings({
	bootProbeTimeout,
	placeFile,
	rootDir,
	timeout,
	uploadCache,
}: ResolvedConfig): RunSettings {
	return {
		bootProbeTimeout,
		placeFile,
		rootDir,
		timeout,
		uploadCache,
	};
}
