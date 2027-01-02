import { fromExact } from "@total-typescript/shoehorn";

import type { StudioDispatch } from "#src/backends/studio/plugin/plugin-payload.ts";
import type { RawCoverageData } from "#src/coverage-data/raw/raw-coverage.ts";
import type { ConfiguredJob } from "#src/executor/executor-types.ts";
import type { JestResult } from "#src/types/jest-result-types.ts";

export interface ConfiguredJobs {
	jobs: [ConfiguredJob, ...Array<ConfiguredJob>];
}

export function studioRequest(
	request: ConfiguredJobs & Partial<StudioDispatch>,
): ConfiguredJobs & StudioDispatch {
	return {
		bail: false,
		runSettings: request.jobs[0].config,
		vmParallel: undefined,
		workspace: request.jobs.some((entry) => entry.pkg !== undefined),
		...request,
	};
}

export function timed<Request extends StudioDispatch>(request: Request, timeout: number): Request {
	return { ...request, runSettings: { ...request.runSettings, timeout } };
}

export function successResult(
	overrides: Partial<JestResult> & { runner?: { coverage?: RawCoverageData } } = {},
): string {
	return JSON.stringify(
		fromExact<JestResult>({
			numFailedTests: 0,
			numPassedTests: 2,
			numPendingTests: 0,
			numTotalTests: 2,
			startTime: 0,
			success: true,
			testResults: [],
			...overrides,
		}),
	);
}

export function envelope(
	entries: Array<{
		elapsedMs?: number;
		gameOutput?: string;
		jestOutput: string;
		jobIndex?: number;
	}>,
	flags: { deferred?: boolean } = {},
): string {
	return JSON.stringify({
		...flags,
		entries: entries.map((entry, jobIndex) => ({ jobIndex, ...entry })),
	});
}
