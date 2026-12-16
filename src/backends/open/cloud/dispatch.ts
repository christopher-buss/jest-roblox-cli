import type { ScriptResult } from "@isentinel/roblox-runner";

import {
	type MaterializerInput,
	toMaterializerEntry,
} from "../../../runner-payload/materializer-script.ts";
import type { DispatchBase, ParallelOption, RawBackendEntry } from "../../interface.ts";
import type { JobBucket } from "./buckets.ts";
import { bucketJobs, bucketScript, resolveBucketCount } from "./buckets.ts";
import type { CollectedEntries, DispatchOutcome } from "./entries.ts";
import { aggregateEntriesByJob, parseStealingEnvelope, toDispatchOutcome } from "./entries.ts";
import type { VersionContext } from "./place-version.ts";
import type { StreamingHooks } from "./pool.ts";
import { drainDeferralsAsync, drainStealingPoolAsync } from "./pool.ts";
import type { PreparedStealing } from "./work-stealing.ts";

/** How an Open Cloud run splits its jobs across tasks. */
export type OpenCloudSharding =
	| {
			/** Fixed buckets, one task per bucket. */
			kind: "static";
			/** Requested shard count, or `"auto"`. */
			parallel: ParallelOption;
	  }
	| {
			/** Stop the run after the first failing package. */
			bail: boolean;
			/** Each task takes the next unclaimed job until none are left. */
			kind: "work-stealing";
			/** Receives each package result as its task streams it. */
			onPackageResult?: StreamingHooks["onPackageResult"] | undefined;
			/** Requested shard count, or `"auto"`. */
			parallel: ParallelOption;
	  }
	| {
			/** Stop the run after the first failing package. */
			bail: boolean;
			/** Fixed buckets whose jobs may defer to a later task. */
			kind: "deferrable";
			/** Requested shard count, or `"auto"`. */
			parallel: ParallelOption;
	  };

export interface StealingRequest {
	bail: boolean;
	inputs: Array<MaterializerInput>;
	onPackageResult?: StreamingHooks["onPackageResult"] | undefined;
	taskTimeout: number;
}

/** What one Open Cloud run dispatches. */
export interface OpenCloudDispatch extends DispatchBase {
	/** How the jobs split across tasks. */
	sharding: OpenCloudSharding;
}

export interface TaskRequest {
	script: string;
	timeout: number;
	version: VersionContext;
}

type DispatchRequest = OpenCloudDispatch & {
	readonly executeAsync: (request: TaskRequest) => Promise<ScriptResult>;
	readonly prepareStealingAsync: (
		request: StealingRequest,
	) => Promise<PreparedStealing | undefined>;
	readonly version: VersionContext;
};

export async function dispatchJobsAsync(request: DispatchRequest): Promise<DispatchOutcome> {
	const { sharding } = request;
	if (sharding.kind === "work-stealing") {
		return runWorkStealingAsync(request, sharding);
	}

	if (sharding.kind === "deferrable") {
		return runDeferrableAsync(request, sharding);
	}

	return runStaticBucketsAsync(request, sharding.parallel);
}

function runScriptWith({
	executeAsync,
	runSettings,
	version,
}: DispatchRequest): (script: string) => Promise<ScriptResult> {
	return async (script) => executeAsync({ script, timeout: runSettings.timeout, version });
}

async function runDeferrableAsync(
	request: DispatchRequest,
	{ bail, parallel }: Extract<OpenCloudSharding, { kind: "deferrable" }>,
): Promise<DispatchOutcome> {
	const runScript = runScriptWith(request);
	const drained = await Promise.all(
		bucketJobs(request.jobs, parallel).map(async (bucket) => {
			const entries = bucket.map(({ job, jobIndex }) => toMaterializerEntry(job, jobIndex));
			return drainDeferralsAsync({ bail, entries, runScript });
		}),
	);

	const collected: CollectedEntries = new Map();
	for (const bucket of drained) {
		for (const [jobIndex, entry] of bucket.collected) {
			collected.set(jobIndex, entry);
		}
	}

	return toDispatchOutcome(
		{
			bailed: drained.some((bucket) => bucket.bailed),
			collected,
			taskJobs: drained.flatMap((bucket) => bucket.taskJobs),
		},
		drained.length,
	);
}

async function runBucketAsync(
	bucket: JobBucket,
	runScript: (script: string) => Promise<ScriptResult>,
): Promise<Array<RawBackendEntry>> {
	const { entries, gameOutput } = parseStealingEnvelope(await runScript(bucketScript(bucket)));
	return entries.map(({ jobIndex, ...entry }) => {
		return { entry, fallbackGameOutput: gameOutput, jobIndex };
	});
}

async function runStaticBucketsAsync(
	request: DispatchRequest,
	parallel: ParallelOption,
): Promise<DispatchOutcome> {
	const runScript = runScriptWith(request);
	const bucketResults = await Promise.all(
		bucketJobs(request.jobs, parallel).map(async (bucket) => runBucketAsync(bucket, runScript)),
	);

	return {
		rawResults: bucketResults.flat(),
		slots: bucketResults.length,
		taskJobs: bucketResults.map((entries) => entries.map(({ jobIndex }) => jobIndex)),
	};
}

async function runWorkStealingAsync(
	request: DispatchRequest,
	{ bail, onPackageResult, parallel }: Extract<OpenCloudSharding, { kind: "work-stealing" }>,
): Promise<DispatchOutcome> {
	const { jobs } = request;
	const prepared = await request.prepareStealingAsync({
		bail,
		inputs: jobs.map((job, jobIndex) => toMaterializerEntry(job, jobIndex)),
		onPackageResult,
		taskTimeout: request.runSettings.timeout,
	});
	if (prepared === undefined) {
		return runDeferrableAsync(request, { bail, kind: "deferrable", parallel });
	}

	const { script, streaming } = prepared;
	const runScript = runScriptWith(request);
	const taskCount = resolveBucketCount(parallel, jobs.length);
	const taskResults = await drainStealingPoolAsync({
		requiredKeyCount: jobs.length,
		runTask: async () => runScript(script),
		streaming,
		taskCount,
	});

	// Parse only after the pool settles: the pool swallows per-task throws.
	const taskEnvelopes = taskResults.map(parseStealingEnvelope);
	return toDispatchOutcome(aggregateEntriesByJob(taskEnvelopes), taskCount);
}
