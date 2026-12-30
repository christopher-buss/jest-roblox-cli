import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromPartial } from "@total-typescript/shoehorn";

import { type } from "arktype";
import { describe, it, vi } from "vitest";

import type { ProjectJob, RunSettings } from "../interface.ts";
import type { RengineLauncher } from "./executable/process.ts";
import { RengineBackend } from "./r-engine.ts";

const RUN_SETTINGS = fromPartial<RunSettings>({ placeFile: "game.rbxl", rootDir: "/p" });

const JOB = fromPartial<ProjectJob>({ argv: { testMatch: [] }, displayName: "a", testFiles: [] });

const requestSchema = type({ jobs: type({ harness: "string" }).array(), workers: "number" });

function settings(files: Record<string, string> = {}) {
	return {
		countPhysicalCores: () => 2,
		fileSystem: createMemoryFileSystem(files).fileSystem,
		rEnginePath: "r-engine",
		workers: { isolate: false, max: 2 },
	};
}

function projectWithFiles(files: number, index: number): ProjectJob {
	const displayName = `project-${index.toString()}`;
	const paths = Array.from({ length: files }, (_, file) => `${displayName}/${file.toString()}`);
	return {
		...JOB,
		displayName,
		runtimeTestPaths: paths,
		testFiles: paths.map((file) => `${file}.luau`),
	};
}

function launcher(
	version: string,
	outputs: ReadonlyArray<string | { jestOutput: string; marks: Array<Array<unknown>> }> = ["{}"],
): RengineLauncher & { runs: Array<string> } {
	const runs: Array<string> = [];
	return {
		readVersion: () => version,
		runBatchAsync: async ({ input }) => {
			runs.push(input);
			const { jobs } = requestSchema.assert(JSON.parse(input));
			const stdout = JSON.stringify({
				results: outputs.map((job, jobIndex) => {
					const { jestOutput, marks } =
						typeof job === "string" ? { jestOutput: job, marks: [] } : job;
					const envelope = JSON.stringify({ entries: [{ jestOutput, jobIndex }] });
					const prefix = /"runnerTestProgress":"([^"]+)"/u.exec(
						jobs[jobIndex]!.harness,
					)?.[1];
					return {
						id: jobIndex.toString(),
						code: 0,
						summary: {
							output: [
								...marks.map((fields) => {
									return {
										kind: "print",
										message: `${prefix}${JSON.stringify(fields)}`,
									};
								}),
								{ kind: "print", message: `@@jest-roblox-envelope@@${envelope}` },
							],
							status: "ok",
						},
					};
				}),
			});
			return { exitCode: 0, stderr: "", stdout };
		},
		runs,
	};
}

describe(RengineBackend, () => {
	it("should run every job in one batch after the version check", async ({ expect }) => {
		expect.assertions(5);

		const countPhysicalCores = vi.fn<() => number>(() => 2);
		const fake = launcher("r-engine 0.30.0");
		const begin = vi.fn<(...args: Array<unknown>) => () => void>().mockReturnValue(() => {});
		const backend = new RengineBackend({
			...settings(),
			countPhysicalCores,
			launcher: fake,
		});

		const result = await backend.runTestsAsync({
			jobs: [JOB],
			progress: fromPartial({ begin }),
			runSettings: RUN_SETTINGS,
		});

		expect(countPhysicalCores).not.toHaveBeenCalled();
		expect(fake.runs).toHaveLength(1);

		const request = requestSchema.assert(JSON.parse(fake.runs[0]!));

		expect(request.jobs[0]!.harness).not.toContain('"testPathPattern":');
		expect(result.rawResults.map(({ entry, jobIndex }) => ({ entry, jobIndex }))).toStrictEqual(
			[{ entry: { jestOutput: "{}" }, jobIndex: 0 }],
		);
		expect(begin).toHaveBeenCalledWith("tests", expect.any(String));
	});

	const sharedPatterns = [
		String.raw`^(a/slow\\.spec|a/zero\\.spec)$`,
		String.raw`^(a/new\\.spec)$`,
	];

	it.for([
		{
			cores: 1,
			isolate: true,
			max: "auto" as const,
			patterns: [
				String.raw`^(a/slow\\.spec)$`,
				String.raw`^(a/new\\.spec)$`,
				String.raw`^(a/zero\\.spec)$`,
			],
			sizes: [1, 1, 1],
			slots: 1,
		},
		{
			cores: 2,
			isolate: false,
			max: "auto" as const,
			patterns: sharedPatterns,
			sizes: [2, 1],
			slots: 2,
		},
		{
			cores: 4,
			isolate: false,
			max: "50%" as const,
			patterns: sharedPatterns,
			sizes: [2, 1],
			slots: 2,
		},
		{
			cores: 2,
			isolate: true,
			max: "auto" as const,
			patterns: [
				String.raw`^(a/slow\\.spec)$`,
				String.raw`^(a/new\\.spec)$`,
				String.raw`^(a/zero\\.spec)$`,
			],
			sizes: [1, 1, 1],
			slots: 2,
		},
	])(
		"should return File Groups to their project (isolate: $isolate, max: $max)",
		async ({ cores, isolate, max, patterns, sizes, slots }, { expect }) => {
			expect.assertions(5);

			const countPhysicalCores = vi.fn<() => number>(() => cores);

			const paths = ["a/slow.spec", "a/new.spec", "a/zero.spec"];
			const fake = launcher(
				"r-engine 0.30.0",
				sizes.map(() => "{}"),
			);
			const backend = new RengineBackend({
				...settings(),
				countPhysicalCores,
				launcher: fake,
				workers: { isolate, max },
			});

			const result = await backend.runTestsAsync({
				jobs: [
					{
						...JOB,
						runtimeTestPaths: paths,
						testFiles: paths.map((file) => `${file}.luau`),
					},
				],
				runSettings: RUN_SETTINGS,
			});

			expect(countPhysicalCores).toHaveBeenCalledTimes(1);
			expect(fake.runs).toHaveLength(1);

			const request = requestSchema.assert(JSON.parse(fake.runs[0]!));

			expect(request.jobs.map(({ harness }) => harness)).toStrictEqual(
				patterns.map((pattern) => {
					return expect.stringContaining(`"testPathPattern":"${pattern}"`);
				}),
			);
			expect(
				result.rawResults.map(({ fileGroup, jobIndex }) => {
					return [fileGroup!.testFileCount, jobIndex];
				}),
			).toStrictEqual(sizes.map((size) => [size, 0]));
			expect(result.timing.slots).toBe(slots);
		},
	);

	it("should balance measured files by duration even when a shorter file failed", async ({
		expect,
	}) => {
		expect.assertions(1);

		const fake = launcher("r-engine 0.30.0", ["{}", "{}"]);
		const backend = new RengineBackend({
			...settings({
				"/p/.jest-roblox/r-engine-host-timings.json": JSON.stringify({
					projects: {
						"project-0": {
							"project-0/0": { durationMs: 20, failed: true },
							"project-0/1": { durationMs: 100, failed: false },
							"project-0/2": { durationMs: 40, failed: false },
							"project-0/3": { durationMs: 50, failed: false },
							"project-0/5": { durationMs: 5, failed: false },
							"project-0/8": { durationMs: 0, failed: false },
						},
					},
					version: 1,
				}),
			}),
			launcher: fake,
		});
		await backend.runTestsAsync({ jobs: [projectWithFiles(9, 0)], runSettings: RUN_SETTINGS });

		const request = requestSchema.assert(JSON.parse(fake.runs[0]!));

		expect(request.jobs.map(({ harness }) => harness)).toStrictEqual([
			expect.stringContaining(
				'"testPathPattern":"^(project-0/1|project-0/5|project-0/8|project-0/4|project-0/7)$"',
			),
			expect.stringContaining(
				'"testPathPattern":"^(project-0/3|project-0/2|project-0/0|project-0/6)$"',
			),
		]);
	});

	it("should choose the group with fewer files when measured totals tie", async ({ expect }) => {
		expect.assertions(1);

		const fake = launcher("r-engine 0.30.0", ["{}", "{}"]);
		const backend = new RengineBackend({
			...settings({
				"/p/.jest-roblox/r-engine-host-timings.json": JSON.stringify({
					projects: {
						"project-0": {
							"project-0/0": { durationMs: 0, failed: false },
							"project-0/1": { durationMs: 60, failed: false },
							"project-0/2": { durationMs: 100, failed: false },
							"project-0/3": { durationMs: 0, failed: false },
							"project-0/4": { durationMs: 40, failed: false },
							"project-0/5": { durationMs: 0, failed: false },
						},
					},
					version: 1,
				}),
			}),
			launcher: fake,
		});
		await backend.runTestsAsync({ jobs: [projectWithFiles(6, 0)], runSettings: RUN_SETTINGS });

		const request = requestSchema.assert(JSON.parse(fake.runs[0]!));

		expect(request.jobs.map(({ harness }) => harness)).toStrictEqual([
			expect.stringContaining('"testPathPattern":"^(project-0/2|project-0/0|project-0/3)$"'),
			expect.stringContaining('"testPathPattern":"^(project-0/1|project-0/4|project-0/5)$"'),
		]);
	});

	it("should keep simulated times out of the host cache when the clock is absent", async ({
		expect,
	}) => {
		expect.assertions(1);

		const options = settings();
		const output = JSON.stringify({
			numFailedTests: 0,
			numPassedTests: 1,
			numPendingTests: 0,
			numTotalTests: 1,
			startTime: 0,
			success: true,
			testResults: [
				{
					numFailingTests: 0,
					numPassingTests: 1,
					numPendingTests: 0,
					perfStats: { runtime: 25 },
					testFilePath: "project-0/0",
					testResults: [],
				},
			],
		});
		const backend = new RengineBackend({
			...options,
			launcher: launcher("r-engine 0.30.0", [output]),
		});

		await backend.runTestsAsync({ jobs: [projectWithFiles(1, 0)], runSettings: RUN_SETTINGS });

		expect(options.fileSystem.existsSync("/p/.jest-roblox/r-engine-host-timings.json")).toBe(
			false,
		);
	});

	it("should keep whole projects with zero or one selected file when isolating", async ({
		expect,
	}) => {
		expect.assertions(2);

		const fake = launcher("r-engine 0.30.0", ["{}", "{}", "{}", "{}"]);
		const backend = new RengineBackend({
			...settings(),
			launcher: fake,
			workers: { isolate: true, max: 2 },
		});
		const result = await backend.runTestsAsync({
			jobs: [projectWithFiles(0, 0), projectWithFiles(1, 1), projectWithFiles(2, 2)],
			runSettings: RUN_SETTINGS,
		});

		const request = requestSchema.assert(JSON.parse(fake.runs[0]!));

		expect(request.jobs.map(({ harness }) => harness)).toStrictEqual([
			expect.not.stringContaining('"testPathPattern":'),
			expect.not.stringContaining('"testPathPattern":'),
			expect.stringContaining('"testPathPattern":"^(project-2/0)$"'),
			expect.stringContaining('"testPathPattern":"^(project-2/1)$"'),
		]);
		expect(result.rawResults.map(({ jobIndex }) => jobIndex)).toStrictEqual([0, 1, 2, 2]);
	});

	it.for([
		{ fileCounts: [2, 3, 5], groupProjects: [0, 1, 1, 2, 2, 2], max: 6, workers: 6 },
		{ fileCounts: [1, 2], groupProjects: [0, 1, 1], max: 5, workers: 3 },
	] as const)(
		"should allocate $max workers across projects with $fileCounts files",
		async ({ fileCounts, groupProjects, max, workers }, { expect }) => {
			expect.assertions(2);

			const fake = launcher(
				"r-engine 0.30.0",
				Array.from<string>({ length: workers }).fill("{}"),
			);
			const backend = new RengineBackend({
				...settings(),
				launcher: fake,
				workers: { isolate: false, max },
			});
			const [first, ...rest] = fileCounts;
			const result = await backend.runTestsAsync({
				jobs: [
					projectWithFiles(first, 0),
					...rest.map((files, index) => projectWithFiles(files, index + 1)),
				],
				runSettings: RUN_SETTINGS,
			});

			expect(requestSchema.assert(JSON.parse(fake.runs[0]!)).workers).toBe(workers);
			expect(result.rawResults.map(({ jobIndex }) => jobIndex)).toStrictEqual(groupProjects);
		},
	);

	it("should split only one of two projects with equal file counts when three workers are available", async ({
		expect,
	}) => {
		expect.assertions(1);

		const backend = new RengineBackend({
			...settings(),
			launcher: launcher("r-engine 0.30.0", ["{}", "{}", "{}"]),
			workers: { isolate: false, max: 3 },
		});
		const result = await backend.runTestsAsync({
			jobs: [
				{
					...JOB,
					runtimeTestPaths: ["a/one", "a/two"],
					testFiles: ["a/one.luau", "a/two.luau"],
				},
				{
					...JOB,
					displayName: "b",
					runtimeTestPaths: ["b/one", "b/two"],
					testFiles: ["b/one.luau", "b/two.luau"],
				},
			],
			runSettings: RUN_SETTINGS,
		});

		expect(
			result.rawResults.map(({ fileGroup, jobIndex }) => {
				return [fileGroup!.testFileCount, jobIndex];
			}),
		).toStrictEqual([
			[1, 0],
			[1, 0],
			[2, 1],
		]);
	});

	it("should keep the host timings of two packages' same-named projects apart", async ({
		expect,
	}) => {
		expect.assertions(1);

		const fake = launcher("r-engine 0.30.0", ["{}", "{}", "{}", "{}"]);
		const backend = new RengineBackend({
			...settings({
				"/p/.jest-roblox/r-engine-host-timings.json": JSON.stringify({
					projects: {
						"@scope/a:server": {
							"server/0": { durationMs: 100, failed: false },
							"server/1": { durationMs: 0, failed: false },
							"server/2": { durationMs: 90, failed: false },
							"server/3": { durationMs: 0, failed: false },
						},
					},
					version: 1,
				}),
			}),
			countPhysicalCores: () => 4,
			launcher: fake,
			workers: { isolate: false, max: 4 },
		});
		const server = { ...projectWithFiles(4, 0), displayName: "server" };
		const paths = ["server/0", "server/1", "server/2", "server/3"];
		const files = { runtimeTestPaths: paths, testFiles: paths.map((file) => `${file}.luau`) };
		await backend.runTestsAsync({
			jobs: [
				{ ...server, ...files, pkg: "@scope/a" },
				{ ...server, ...files, pkg: "@scope/b" },
			],
			runSettings: RUN_SETTINGS,
		});

		const request = requestSchema.assert(JSON.parse(fake.runs[0]!));

		expect(request.jobs.map(({ harness }) => harness)).toStrictEqual([
			expect.stringContaining('"testPathPattern":"^(server/0)$"'),
			expect.stringContaining('"testPathPattern":"^(server/2|server/1|server/3)$"'),
			expect.stringContaining('"testPathPattern":"^(server/0|server/2)$"'),
			expect.stringContaining('"testPathPattern":"^(server/1|server/3)$"'),
		]);
	});

	it("should write host timings under the workspace project key", async ({ expect }) => {
		expect.assertions(1);

		const options = settings();
		const output = JSON.stringify({
			numFailedTests: 0,
			numPassedTests: 1,
			numPendingTests: 0,
			numTotalTests: 1,
			startTime: 0,
			success: true,
			testResults: [
				{
					numFailingTests: 0,
					numPassingTests: 1,
					numPendingTests: 0,
					testFilePath: "server/0",
					testResults: [],
				},
			],
		});
		const backend = new RengineBackend({
			...options,
			launcher: launcher("r-engine 0.30.0", [
				{
					jestOutput: output,
					marks: [
						["file-start", "server/0", 0],
						["file-end", 0.025],
					],
				},
			]),
		});
		await backend.runTestsAsync({
			jobs: [
				{
					...JOB,
					displayName: "server",
					pkg: "@scope/a",
					runtimeTestPaths: ["server/0"],
					testFiles: ["server/0.luau"],
				},
			],
			runSettings: RUN_SETTINGS,
		});

		expect(
			JSON.parse(
				options.fileSystem.readFileSync(
					"/p/.jest-roblox/r-engine-host-timings.json",
					"utf8",
				),
			),
		).toStrictEqual({
			projects: { "@scope/a:server": { "server/0": { durationMs: 25, failed: false } } },
			version: 1,
		});
	});

	it("should end the progress stage and time the batch", async ({ expect }) => {
		expect.assertions(2);

		const done = vi.fn<() => void>();
		vi.spyOn(Date, "now").mockReturnValueOnce(1000).mockReturnValueOnce(1250);
		const backend = new RengineBackend({
			...settings(),
			launcher: launcher("r-engine 0.30.0"),
		});

		const result = await backend.runTestsAsync({
			jobs: [JOB],
			progress: fromPartial({ begin: () => done }),
			runSettings: RUN_SETTINGS,
		});

		expect(done).toHaveBeenCalledOnce();
		expect(result.timing).toStrictEqual({ executionMs: 250, slots: 1 });
	});

	it("should run nothing when r-engine is too old", async ({ expect }) => {
		expect.assertions(2);

		const fake = launcher("r-engine 0.26.0");
		const backend = new RengineBackend({
			...settings(),
			launcher: fake,
		});

		await expect(
			backend.runTestsAsync({ jobs: [JOB], runSettings: RUN_SETTINGS }),
		).rejects.toThrow("needs r-engine 0.30.0 or newer");
		expect(fake.runs).toHaveLength(0);
	});
});
