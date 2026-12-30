import { indexArgv } from "../../../../runner-payload/jest-argv.ts";
import { generateTestScript } from "../../../../runner-payload/test-script.ts";
import type { ParallelOption, ProjectJob } from "../../../interface.ts";

const PARALLEL_AUTO_CAP = 3;

export type JobBucket = Array<BucketJob>;

interface BucketJob {
	job: ProjectJob;
	jobIndex: number;
}

export function bucketScript(bucket: JobBucket): string {
	return generateTestScript(bucket.map(({ job, jobIndex }) => indexArgv(job.argv, jobIndex)));
}

export function resolveBucketCount(parallel: ParallelOption, jobCount: number): number {
	if (parallel === undefined) {
		return 1;
	}

	if (parallel === "auto") {
		return Math.min(jobCount, PARALLEL_AUTO_CAP);
	}

	if (parallel < 1) {
		throw new Error(`--parallel must be >= 1, got ${parallel.toString()}`);
	}

	return Math.min(Math.floor(parallel), jobCount);
}

export function bucketJobs(jobs: Array<ProjectJob>, parallel: ParallelOption): Array<JobBucket> {
	const bucketCount = resolveBucketCount(parallel, jobs.length);
	const buckets = Array.from({ length: bucketCount }, (): JobBucket => []);

	for (const [jobIndex, job] of jobs.entries()) {
		// oxlint-disable-next-line typescript/no-non-null-assertion -- index always valid
		buckets[jobIndex % bucketCount]!.push({ job, jobIndex });
	}

	return buckets;
}
