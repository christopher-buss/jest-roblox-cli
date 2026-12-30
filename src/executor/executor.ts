import assert from "node:assert/strict";
import process from "node:process";
import type { Except } from "type-fest";

import { type Backend, dispatchAsync, type DispatchPlan } from "../backends/dispatch-request.ts";
import type {
	BackendResult,
	BackendTiming,
	ProjectJob,
	RawBackendEntry,
} from "../backends/interface.ts";
import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { mergeFileGroupResults } from "../results/merge-group-results.ts";
import { buildJestArgv } from "../runner-payload/jest-argv.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import type { TsconfigMappingCache, TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import { type EntryContext, processOrRecoverEntry } from "./entry/process-entry.ts";
import type { ConfiguredJob, ExecuteResult } from "./executor-types.ts";
import { resolveSnapshotFormat } from "./snapshots/snapshot-format.ts";
import { recordBackendTimingSpans, recordLuauTimingSpans } from "./timing-spans.ts";

/** One project to run, before the executor resolves it into a job. */
export interface ProjectInput {
	/** Resolved config for this project. */
	config: ResolvedConfig;
	/** Color for the project label in output. */
	displayColor?: string | undefined;
	/** Label shown for the project in output. */
	displayName?: string | undefined;
	/** Workspace package this project belongs to. */
	pkg?: string | undefined;
	/** Studio-only: forwarded to `ConfiguredJob.runtimeInjectionPaths`. */
	runtimeInjectionPaths?: Array<string> | undefined;
	/** Test files the project runs. */
	testFiles: Array<string>;
}

/** Input to `executeJobsAsync`. */
export interface ExecuteJobsOptions extends Except<DispatchPlan, "jobs"> {
	/** Backend that runs the jobs. */
	backend: Backend;
	/** Where the run reads and writes. */
	fileSystem: FileSystem;
	/** Jobs to dispatch, in order. */
	jobs: Array<ConfiguredJob>;
	/** Run start time, in epoch milliseconds. */
	startTime: number;
	/** Span-tree profiler owned by the top-level run. */
	timing: TimingCollector;
	/** Tsconfig mappings the jobs were built against. */
	tsconfigCache: TsconfigMappingCache;
	/** How a tsconfig is read. */
	tsconfigReader: TsconfigReader;
}

/** One job's processed result, naming the job it answers. */
export interface JobResult extends ExecuteResult {
	/** Index of the job in the request. */
	jobIndex: number;
}

/** Output of `executeJobsAsync`. */
export interface RunProjectsResult {
	/** Timing the backend reported for the dispatch. */
	backendTiming: BackendTiming;
	/** Processed result per job that ran, in job order. */
	results: Array<JobResult>;
}

export interface BuildProjectJobOptions {
	cache: TsconfigMappingCache;
	fileSystem: FileSystem;
	project: ProjectInput;
	runnerTiming?: boolean | undefined;
	tsconfigReader: TsconfigReader;
}

/** Signature of `executeJobsAsync`, for injection. */
export type ExecuteJobs = typeof executeJobsAsync;

type JobEntries = [RawBackendEntry, ...Array<RawBackendEntry>];

/**
 * Dispatch built jobs and post-process each result.
 * @param options - Jobs, their tsconfig cache, backend and run settings.
 * @returns Results per job that ran, each naming its job.
 * @throws When a backend result names no job, a job twice, or a job is
 *   missing from a run that did not bail.
 */
export async function executeJobsAsync(options: ExecuteJobsOptions): Promise<RunProjectsResult> {
	const { fileSystem, jobs, timing, tsconfigCache, tsconfigReader } = options;

	const backendResult = await dispatchToBackendAsync({ jobs, options, timing });
	const ran = pairByJobIndex(jobs, backendResult);

	const context = {
		backendTiming: backendResult.timing,
		fileSystem,
		notices: new Set<string>(),
		startTime: options.startTime,
		timing,
		tsconfigCache,
		tsconfigReader,
	} satisfies EntryContext;

	const results = timing.profile("processResults", () => {
		const processed = ran.map(({ job, jobIndex, raws }) => {
			const entries = raws.map((raw) => processOrRecoverEntry({ context, job, raw }));
			if (entries.length > 1) {
				return { ...mergeFileGroupResults(entries), jobIndex };
			}

			const [first] = entries;
			return { ...first, jobIndex };
		});
		if (backendResult.taskJobs !== undefined) {
			measureTaskResults(processed, backendResult.taskJobs);
		}

		return processed;
	});

	writeNotices(context.notices);

	return { backendTiming: backendResult.timing, results };
}

export function buildProjectJob({
	cache,
	fileSystem,
	project,
	runnerTiming,
	tsconfigReader,
}: BuildProjectJobOptions): ConfiguredJob {
	const config = resolveSnapshotFormat({
		// Resolve here: the materializer freezes jobs.
		cache,
		config: project.config,
		fileSystem,
		testFiles: project.testFiles,
		tsconfigReader,
	});
	return {
		argv: buildJestArgv({ config, runnerTiming }),
		config,
		displayColor: project.displayColor,
		displayName: project.displayName ?? "",
		pkg: project.pkg,
		runtimeInjectionPaths: project.runtimeInjectionPaths,
		testFiles: project.testFiles,
	};
}

function writeNotices(notices: ReadonlySet<string>): void {
	for (const notice of notices) {
		process.stderr.write(`${notice}\n`);
	}
}

function measureTaskResults(
	results: ReadonlyArray<JobResult>,
	taskJobs: ReadonlyArray<ReadonlyArray<number>>,
): void {
	const byIndex = new Map(results.map((result) => [result.jobIndex, result.timing]));
	for (const jobIndexes of taskJobs) {
		const timings = jobIndexes.map((index) => {
			const timing = byIndex.get(index);
			assert(timing !== undefined, "a task measures only jobs with results");
			timing.items = [];
			return timing;
		});
		const [first] = timings;
		if (first !== undefined) {
			first.items = [
				{
					setupMs: timings.reduce((sum, timing) => sum + (timing.setupMs ?? 0), 0),
					testsMs: timings.reduce((sum, timing) => sum + timing.testsMs, 0),
				},
			];
		}
	}
}

function indexRawResults(
	jobs: ReadonlyArray<ProjectJob>,
	rawResults: ReadonlyArray<RawBackendEntry>,
): Map<number, JobEntries> {
	const byIndex = new Map<number, JobEntries>();
	for (const raw of rawResults) {
		const job = jobs[raw.jobIndex];
		if (job === undefined) {
			throw new Error(
				`Backend returned a result for job ${raw.jobIndex.toString()}, but the run has ${jobs.length.toString()} jobs`,
			);
		}

		const existing = byIndex.get(raw.jobIndex);
		if (existing !== undefined) {
			if (raw.fileGroup !== undefined && existing[0].fileGroup !== undefined) {
				existing.push(raw);
				continue;
			}

			throw new Error(
				`Backend returned two results for job ${raw.jobIndex.toString()} (${job.displayName})`,
			);
		}

		byIndex.set(raw.jobIndex, [raw]);
	}

	return byIndex;
}

function pairByJobIndex<Job extends ProjectJob>(
	jobs: Array<Job>,
	{ bailed, rawResults }: Pick<BackendResult, "bailed" | "rawResults">,
): Array<{ job: Job; jobIndex: number; raws: JobEntries }> {
	const byIndex = indexRawResults(jobs, rawResults);
	const ran: Array<{ job: Job; jobIndex: number; raws: JobEntries }> = [];
	const missing: Array<string> = [];
	for (const [jobIndex, job] of jobs.entries()) {
		const raws = byIndex.get(jobIndex);
		if (raws === undefined) {
			missing.push(job.displayName);
		} else {
			ran.push({ job, jobIndex, raws });
		}
	}

	if (bailed !== true && missing.length > 0) {
		throw new Error(
			`Backend returned no result for ${missing.length.toString()} job(s): ${missing.join(", ")}`,
		);
	}

	return ran;
}

async function dispatchToBackendAsync({
	jobs,
	options,
	timing,
}: {
	jobs: Array<ConfiguredJob>;
	options: ExecuteJobsOptions;
	timing: TimingCollector;
}): Promise<BackendResult> {
	return timing.profileAsync("backend.runTests", async () => {
		const result = await dispatchAsync(options.backend, {
			bail: options.bail,
			jobs,
			parallel: options.parallel,
			progress: options.progress,
			runSettings: options.runSettings,
			vmParallel: options.vmParallel,
			workspace: options.workspace,
		});
		// Must run inside this frame so the spans nest under `backend.runTests`.
		recordBackendTimingSpans(timing, result.timing);
		recordLuauTimingSpans(timing, result.rawResults);
		return result;
	});
}
