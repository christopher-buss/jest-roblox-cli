import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { createPassingResult } from "#test/helpers/unit/executor-spec-results.ts";
import { fakeTimingCollector } from "#test/helpers/unit/fake-timing-collector.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import type { Backend } from "../backends/dispatch-request.ts";
import type { RawBackendEntry } from "../backends/interface.ts";
import type { ConfiguredJob } from "./executor-types.ts";
import { executeJobsAsync } from "./executor.ts";

function makeJob(displayName: string): ConfiguredJob {
	return fromAny({ config: createResolvedConfig(), displayName, testFiles: [] });
}

function backendAnswering(jobIndices: Array<number>): Backend {
	return fromAny({
		kind: "open-cloud",
		runTestsAsync: async () => {
			return {
				rawResults: jobIndices.map((jobIndex): RawBackendEntry => {
					return {
						entry: { jestOutput: JSON.stringify(createPassingResult()) },
						jobIndex,
					};
				}),
				timing: { executionMs: 0, uploadMs: 0 },
			};
		},
	});
}

async function executeAsync(backend: Backend): ReturnType<typeof executeJobsAsync> {
	return executeJobsAsync({
		backend,
		fileSystem: createMemoryFileSystem().fileSystem,
		jobs: [makeJob("alpha")],
		runSettings: createResolvedConfig(),
		startTime: 0,
		timing: { ...fakeTimingCollector(), enabled: false },
		tsconfigCache: new Map(),
		tsconfigReader: () => null,
	});
}

describe(executeJobsAsync, () => {
	it("should refuse a backend result that names a job twice", async ({ expect }) => {
		expect.assertions(1);

		await expect(executeAsync(backendAnswering([0, 0]))).rejects.toThrow(
			"Backend returned two results for job 0 (alpha)",
		);
	});

	it("should preserve batch-scoped Game Output for a single whole-project result", async ({
		expect,
	}) => {
		expect.assertions(1);

		const backend = {
			kind: "open-cloud",
			runTestsAsync: async () => {
				return {
					rawResults: [
						{
							entry: {
								gameOutput: JSON.stringify([
									{ message: "batch log", messageType: 0, timestamp: 0 },
								]),
								jestOutput: JSON.stringify(createPassingResult()),
							},
							gameOutputScope: "batch" as const,
							jobIndex: 0,
						},
					],
					timing: { executionMs: 0, uploadMs: 0 },
				};
			},
		} satisfies Backend;
		const { results } = await executeAsync(backend);

		expect(results[0]).toMatchObject({ gameOutputScope: "batch" });
	});
});
