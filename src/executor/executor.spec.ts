import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import process from "node:process";
import { describe, it, vi } from "vitest";

import { createPassingResult } from "#test/helpers/unit/executor-spec-results.ts";
import { fakeTimingCollector } from "#test/helpers/unit/fake-timing-collector.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import type { Backend } from "../backends/dispatch-request.ts";
import type { RawBackendEntry } from "../backends/interface.ts";
import type { PerTestCoverageEntry } from "../protocol/coverage.ts";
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

async function executeAsync(
	backend: Backend,
	jobs = [makeJob("alpha")],
): ReturnType<typeof executeJobsAsync> {
	return executeJobsAsync({
		backend,
		fileSystem: createMemoryFileSystem().fileSystem,
		jobs,
		runSettings: createResolvedConfig(),
		startTime: 0,
		timing: { ...fakeTimingCollector(), enabled: false },
		tsconfigCache: new Map(),
		tsconfigReader: () => null,
	});
}

function fileGroup(file: string, withArtifacts: boolean): RawBackendEntry {
	const result = createPassingResult();
	const runner = withArtifacts
		? {
				perTestCoverage: [{ delta: {}, testCaseId: file, testFilePath: file }],
			}
		: undefined;
	return {
		entry: {
			gameOutput: withArtifacts
				? JSON.stringify([{ message: file, messageType: 0, timestamp: 0 }])
				: undefined,
			jestOutput: JSON.stringify({ ...result, runner }),
		},
		fileGroup: { testFileCount: 1 },
		jobIndex: 0,
	};
}

function coverageBackend(delta: PerTestCoverageEntry["delta"]): Backend {
	const jestOutput = JSON.stringify({
		...createPassingResult(),
		runner: { perTestCoverage: [{ delta, testCaseId: "adds", testFilePath: "m.spec" }] },
	});
	return {
		kind: "studio",
		runTestsAsync: async () => {
			return {
				rawResults: [0, 1].map((jobIndex) => ({ entry: { jestOutput }, jobIndex })),
				timing: { executionMs: 0 },
			};
		},
	};
}

function groupedBackend(rawResults: Array<RawBackendEntry>): Backend {
	return {
		kind: "r-engine",
		runTestsAsync: async () => ({ rawResults, timing: { executionMs: 0 } }),
	};
}

describe(executeJobsAsync, () => {
	it("should tell the user once when the plugin sends no hit counts", async ({ expect }) => {
		expect.assertions(1);

		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

		await executeAsync(coverageBackend({ "m.luau": { s: [1] } }), [makeJob("a"), makeJob("b")]);

		expect(stderr.mock.calls).toStrictEqual([
			[
				"Warning: The jest-roblox Studio plugin is old: it sends no hit counts with the per-test coverage. " +
					"A statement that one test runs more than once counts as static. " +
					"Update the plugin to match this CLI.\n",
			],
		]);
	});

	it.for<[string, PerTestCoverageEntry["delta"]]>([
		["the hit counts are there", { "m.luau": { hits: [2], s: [1] } }],
		["no test covered a statement", {}],
	])("should print no plugin notice when %s", async ([, delta], { expect }) => {
		expect.assertions(1);

		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

		await executeAsync(coverageBackend(delta), [makeJob("a"), makeJob("b")]);

		expect(stderr).not.toHaveBeenCalled();
	});

	it("should combine the results of each Open Cloud task into one timing item", async ({
		expect,
	}) => {
		expect.assertions(1);

		const backend = {
			kind: "open-cloud",
			runTestsAsync: async () => {
				return {
					rawResults: [undefined, 0.025, 0.04].map((setup, jobIndex) => {
						return {
							entry: {
								jestOutput: JSON.stringify({
									...createPassingResult(),
									runner: { setup },
								}),
							},
							jobIndex,
						};
					}),
					taskJobs: [[2, 0], [], [1]],
					timing: { executionMs: 100, slots: 2 },
				};
			},
		} satisfies Backend;
		const { results } = await executeAsync(backend, [makeJob("a"), makeJob("b"), makeJob("c")]);

		expect(results.map(({ timing }) => timing.items)).toStrictEqual([
			[],
			[{ setupMs: 25, testsMs: 15 }],
			[{ setupMs: 40, testsMs: 30 }],
		]);
	});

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

	it("should merge File Group output and attribution for the project", async ({ expect }) => {
		expect.assertions(3);

		const { results } = await executeAsync(
			groupedBackend([
				fileGroup("a.spec", true),
				fileGroup("b.spec", true),
				fileGroup("c.spec", false),
			]),
		);

		expect(results).toHaveLength(1);
		expect(results[0]!.attribution!.tests.map(({ testId }) => testId)).toStrictEqual([
			"a.spec::a.spec",
			"b.spec::b.spec",
		]);
		expect(results[0]!.gameOutput).toContain("b.spec");
	});

	it("should leave Game Output absent when no File Group returns it", async ({ expect }) => {
		expect.assertions(1);

		const { results } = await executeAsync(
			groupedBackend([fileGroup("a.spec", false), fileGroup("b.spec", false)]),
		);

		expect(results[0]!.gameOutput).toBeUndefined();
	});

	it.for([
		["group", "full"],
		["full", "group"],
	] as const)(
		"should reject a File Group mixed with a whole-project entry (order: %j)",
		async (order, { expect }) => {
			expect.assertions(1);

			const full = fileGroup("a.spec", false);
			delete full.fileGroup;
			const entries = { full, group: fileGroup("b.spec", false) };

			await expect(
				executeAsync(groupedBackend(order.map((kind) => entries[kind]))),
			).rejects.toThrow("Backend returned two results for job 0 (alpha)");
		},
	);
});
