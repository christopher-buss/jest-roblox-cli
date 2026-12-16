import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { DEFAULT_CONFIG, runJestRobloxAsync } from "@isentinel/jest-roblox/api";

import { type } from "arktype";
import { describe, it, vi } from "vitest";

import { outputRunAsync } from "#src/output/output.ts";
import { nodeRunSeams } from "#src/run/seams.ts";
import { createFakeRengine, type FakeJob } from "#test/helpers/integration/fake-r-engine.ts";

type RunOptions = Parameters<typeof runJestRobloxAsync>[0];

const ROOT = "/project";
const requestSchema = type({
	jobs: type({ args: "string[]", harness: "string" }).array(),
	workers: "number",
});
const SNAPSHOT_DIRECTORY = `${ROOT}/out/client/__snapshots__`;

const PASSING_RESULT = {
	numFailedTests: 0,
	numPassedTests: 2,
	numPendingTests: 0,
	numTotalTests: 2,
	startTime: 0,
	success: true,
	testResults: [
		{
			numFailingTests: 0,
			numPassingTests: 2,
			numPendingTests: 0,
			testFilePath: "ReplicatedStorage/client/math.spec",
			testResults: [
				{
					ancestorTitles: [],
					failureMessages: [],
					fullName: "adds",
					status: "passed",
					title: "adds",
				},
				{
					ancestorTitles: [],
					failureMessages: [],
					fullName: "subtracts",
					status: "passed",
					title: "subtracts",
				},
			],
		},
	],
};
const PASSING_RUN = JSON.stringify(PASSING_RESULT);

function startRun(
	jobs: ReadonlyArray<FakeJob>,
	{
		cli = {},
		coverage = false,
		existingFileSystem,
		files = {},
		projectNames = ["client"],
		projectTimeout = DEFAULT_CONFIG.projectTimeout,
		testNames = ["math"],
		updateSnapshot = false,
		version = "r-engine 0.30.0",
		workers,
	}: {
		cli?: RunOptions["cli"];
		coverage?: boolean;
		existingFileSystem?: ReturnType<typeof createMemoryFileSystem>["fileSystem"];
		files?: Record<string, string>;
		projectNames?: ReadonlyArray<string>;
		projectTimeout?: number;
		testNames?: ReadonlyArray<string>;
		updateSnapshot?: boolean;
		version?: string;
		workers?: RunOptions["config"]["workers"];
	} = {},
) {
	const fileSystem =
		existingFileSystem ??
		createMemoryFileSystem({
			[`${ROOT}/default.project.json`]: JSON.stringify({
				name: "test",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: Object.fromEntries(
						projectNames.map((name) => [name, { $path: `out/${name}` }]),
					),
				},
			}),
			...Object.fromEntries(
				projectNames.flatMap((name) => {
					return testNames.map((file) => [`${ROOT}/out/${name}/${file}.spec.luau`, ""]);
				}),
			),
			...files,
		}).fileSystem;
	const fake = createFakeRengine({
		jobs,
		version,
		writeFile: (path, contents) => {
			fileSystem.writeFileSync(path, contents);
		},
	});
	const seams = nodeRunSeams();
	const run = runJestRobloxAsync({
		cli: { ...cli, collectCoverage: coverage, updateSnapshot },
		config: {
			...structuredClone(DEFAULT_CONFIG),
			backend: "r-engine",
			luauRoots: projectNames.map((name) => `out/${name}`),
			projects: projectNames.map((name) => {
				return {
					test: {
						displayName: name,
						include: [`out/${name}/**/*.spec.luau`],
						outDir: `out/${name}`,
						projectTimeout,
					},
				};
			}),
			rojoProject: "default.project.json",
			rootDir: ROOT,
			testMatch: ["**/*.spec.luau"],
			...(workers === undefined ? {} : { workers }),
		},
		fileSystem,
		seams: {
			...seams,
			childProcess: fake.childProcess,
			openBackend: (options) => {
				return seams.openBackend({ ...options, countPhysicalCores: () => 2 });
			},
			tsconfigReader: () => null,
		},
	});
	return { fake, fileSystem, run };
}

function suiteTimes(
	files: ReadonlyArray<{ file: string; runtime: number }>,
	projectName = "client",
): string {
	return JSON.stringify({
		...PASSING_RESULT,
		testResults: files.map(({ file, runtime }) => {
			return {
				...PASSING_RESULT.testResults[0],
				perfStats: { runtime },
				testFilePath: `ReplicatedStorage/${projectName}/${file}.spec`,
			};
		}),
	});
}

describe("r-engine backend", () => {
	it("should report active file time across more File Groups than workers", async ({
		expect,
	}) => {
		expect.assertions(3);

		let now = 0;
		vi.spyOn(Date, "now").mockImplementation(() => {
			now += 1000;
			return now;
		});
		const intervals = [
			{ end: 0.125, file: "alpha", start: 0 },
			{ end: 0.1875, file: "beta", start: 0.0625 },
			{ end: 0.375, file: "gamma", start: 0.25 },
		];
		const { fake, fileSystem, run } = startRun(
			intervals.map(({ end, file, start }) => {
				return {
					jestOutput: suiteTimes([{ file, runtime: 125 }]),
					output: [
						mark("file-start", `ReplicatedStorage/client/${file}.spec`, start),
						mark("file-end", end),
					],
				};
			}),
			{
				cli: { formatters: ["default"] },
				testNames: intervals.map(({ file }) => file),
				workers: { isolate: true, max: 2 },
			},
		);
		const result = await run;
		const stdout = vi.spyOn(console, "log").mockImplementation(() => {});

		await outputRunAsync({ dependencies: { fileSystem }, result });

		const request = requestSchema.assert(fake.requests[0]);

		expect(request.workers).toBe(2);
		expect(request.jobs).toHaveLength(3);
		expect(stdout.mock.calls.flat().join("\n")).toContain("files 313ms");
	});

	it("should merge coverage and snapshot writes from isolated File Groups", async ({
		expect,
	}) => {
		expect.assertions(8);

		const files = ["math", "other"];
		const { fake, fileSystem, run } = startRun(
			files.map((file, index) => {
				return {
					jestOutput: JSON.stringify({
						runner: {
							coverage: { "out/client/math.luau": { s: { "0": index + 2 } } },
							snapshotWrites: {
								[`ReplicatedStorage/client/__snapshots__/${file}.spec.snap.luau`]:
									file,
							},
						},
						success: true,
						value: {
							...PASSING_RESULT,
							testResults: PASSING_RESULT.testResults.map((result) => {
								return {
									...result,
									testFilePath: `ReplicatedStorage/client/${file}.spec`,
								};
							}),
						},
					}),
				};
			}),
			{
				cli: { fileWorkers: 1 },
				coverage: true,
				testNames: files,
				workers: { isolate: true, max: 4 },
			},
		);
		const { projectResults } = await run;
		const request = requestSchema.assert(fake.requests[0]);

		expect(fake.requests).toHaveLength(1);
		expect(request.workers).toBe(1);
		expect(request.jobs).toHaveLength(2);
		expect(projectResults).toHaveLength(1);
		expect(projectResults[0]!.result.result.numPassedTests).toBe(4);
		expect(projectResults[0]!.result.coverageData).toStrictEqual({
			"out/client/math.luau": { s: { "0": 5 } },
		});
		expect(
			fileSystem.readFileSync(`${ROOT}/out/client/__snapshots__/math.spec.snap.luau`, "utf8"),
		).toBe("math");
		expect(
			fileSystem.readFileSync(
				`${ROOT}/out/client/__snapshots__/other.spec.snap.luau`,
				"utf8",
			),
		).toBe("other");
	});

	it("should balance File Groups by file count after a run with unequal suite times", async ({
		expect,
	}) => {
		expect.assertions(7);

		const testNames = ["fast", "medium", "slow", "slowest"];
		const first = startRun(
			[
				{
					jestOutput: suiteTimes([
						{ file: "fast", runtime: 20_000 },
						{ file: "medium", runtime: 40_000 },
						{ file: "slow", runtime: 70_000 },
						{ file: "slowest", runtime: 110_000 },
					]),
				},
			],
			{ projectTimeout: 0, testNames, workers: { max: 1 } },
		);
		await first.run;

		const firstRequest = requestSchema.assert(first.fake.requests[0]);

		expect(firstRequest.workers).toBe(1);
		expect(firstRequest.jobs.map(({ args }) => args.slice(-2))).toStrictEqual([
			["--max-wall-seconds", "60"],
		]);
		expect(first.fileSystem.existsSync(`${ROOT}/.jest-roblox/r-engine-host-timings.json`)).toBe(
			false,
		);

		const second = startRun(
			[
				{
					jestOutput: suiteTimes([
						{ file: "fast", runtime: 2 },
						{ file: "slow", runtime: 7 },
					]),
				},
				{
					jestOutput: suiteTimes([
						{ file: "medium", runtime: 4 },
						{ file: "slowest", runtime: 9 },
					]),
				},
			],
			{ existingFileSystem: first.fileSystem, projectTimeout: 75_000, testNames },
		);
		const { projectResults } = await second.run;
		const request = requestSchema.assert(second.fake.requests[0]);

		expect(request.workers).toBe(2);
		expect(request.jobs.map(({ harness }) => harness)).toStrictEqual([
			expect.stringMatching(/fast.*slow/),
			expect.stringMatching(/medium.*slowest/),
		]);
		expect(request.jobs.map(({ args }) => args.slice(-2))).toStrictEqual([
			["--max-wall-seconds", "75"],
			["--max-wall-seconds", "75"],
		]);
		expect(projectResults[0]!.result.result.testResults).toHaveLength(4);
	});

	it("should share the batch worker limit equally across projects with equal file counts", async ({
		expect,
	}) => {
		expect.assertions(3);

		const projectNames = ["client", "server"];
		const testNames = ["alpha", "beta", "gamma", "delta"];
		const timedJobs = [
			{ jestOutput: suiteTimes(testNames.map((file) => ({ file, runtime: 9 }))) },
			{
				jestOutput: suiteTimes(
					testNames.map((file) => ({ file, runtime: 3 })),
					"server",
				),
			},
		];
		const first = startRun(timedJobs, { projectNames, testNames, workers: { max: 1 } });
		await first.run;

		expect(requestSchema.assert(first.fake.requests[0]).jobs).toHaveLength(2);

		const second = startRun(
			timedJobs.flatMap((job) => testNames.map(() => job)),
			{
				existingFileSystem: first.fileSystem,
				projectNames,
				testNames,
				workers: { max: 4 },
			},
		);
		await second.run;
		const request = requestSchema.assert(second.fake.requests[0]);

		expect(request.workers).toBe(4);
		expect(
			request.jobs.map(({ harness }) => harness.includes("ReplicatedStorage/client/")),
		).toStrictEqual([true, true, false, false]);
	});

	it("should balance the next run by recorded host time and fill unmeasured files by count", async ({
		expect,
	}) => {
		expect.assertions(1);

		const testNames = ["fast", "medium", "slow", "slowest"];
		const first = startRun(
			[
				{
					jestOutput: suiteTimes(testNames.map((file) => ({ file, runtime: 5 }))),
					output: [
						mark("file-start", "ReplicatedStorage/client/fast.spec", 0),
						mark("file-end", 10),
						mark("file-start", "ReplicatedStorage/client/medium.spec", 10),
						mark("file-end", 40),
						mark("file-start", "ReplicatedStorage/client/slow.spec", 40),
						mark("file-end", 100),
						mark("file-start", "ReplicatedStorage/client/slowest.spec", 100),
						mark("file-end", 210),
					],
				},
			],
			{ testNames, workers: { max: 1 } },
		);
		await first.run;

		first.fileSystem.writeFileSync(`${ROOT}/out/client/new.spec.luau`, "");
		const second = startRun(
			[
				["slowest", "new"],
				["slow", "medium", "fast"],
			].map((group) => {
				return { jestOutput: suiteTimes(group.map((file) => ({ file, runtime: 5 }))) };
			}),
			{ existingFileSystem: first.fileSystem, workers: { max: 2 } },
		);
		await second.run;

		const request = requestSchema.assert(second.fake.requests[0]);

		expect(request.jobs.map(({ harness }) => harness)).toStrictEqual([
			expect.stringMatching(/slowest.*new/),
			expect.stringMatching(/slow.*medium.*fast/),
		]);
	});

	it("should write snapshot changes returned in a batch job's results", async ({ expect }) => {
		expect.assertions(4);

		const existingPath = `${SNAPSHOT_DIRECTORY}/math.spec.snap.luau`;
		const arithmeticPath = `${SNAPSHOT_DIRECTORY}/arithmetic.spec.snap.luau`;
		const { fake, fileSystem, run } = startRun(
			[
				{
					jestOutput: JSON.stringify({
						...PASSING_RESULT,
						runner: {
							snapshotWrites: {
								"ReplicatedStorage/client/__snapshots__/arithmetic.spec.snap.luau":
									'return { ["multiplies 1"] = "9" }',
								"ReplicatedStorage/client/__snapshots__/math.spec.snap.luau":
									'return { ["adds 1"] = "4" }',
							},
						},
					}),
				},
			],
			{ files: { [existingPath]: 'return { ["adds 1"] = "3" }' }, updateSnapshot: true },
		);

		const { projectResults } = await run;

		expect(projectResults[0]!.result.exitCode).toBe(0);
		expect(fake.requests).toMatchObject([
			{ jobs: [{ harness: expect.stringContaining('"updateSnapshot":true') }] },
		]);
		expect(fileSystem.readFileSync(existingPath, "utf8")).toBe('return { ["adds 1"] = "4" }');
		expect(fileSystem.readFileSync(arithmeticPath, "utf8")).toBe(
			'return { ["multiplies 1"] = "9" }',
		);
	});

	it("should return the coverage counts from the batch job output", async ({ expect }) => {
		expect.assertions(1);

		const { run } = startRun(
			[
				{
					jestOutput: JSON.stringify({
						runner: { coverage: { "out/client/math.luau": { s: { "0": 3 } } } },
						success: true,
						value: PASSING_RESULT,
					}),
				},
			],
			{ coverage: true },
		);
		const { projectResults } = await run;

		expect(projectResults[0]!.result.coverageData).toStrictEqual({
			"out/client/math.luau": { s: { "0": 3 } },
		});
	});

	it("should run each project as one batch job and pass its tests", async ({ expect }) => {
		expect.assertions(4);

		const { fake, fileSystem, run } = startRun([{ jestOutput: PASSING_RUN }]);
		const result = await run;
		const { projectResults } = result;
		const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(console, "log").mockImplementation(() => {});

		await outputRunAsync({ dependencies: { fileSystem }, result });

		expect(fake.requests).toHaveLength(1);
		expect(projectResults[0]!.result.exitCode).toBe(0);
		expect(projectResults[0]!.result.result.numPassedTests).toBe(2);
		expect(stderr.mock.calls.flat().join("\n")).not.toContain("does not emulate these members");
	});

	function mark(...fields: ReadonlyArray<unknown>) {
		return { kind: "progress", message: JSON.stringify(fields) };
	}

	function missing(member: string) {
		return { kind: "missing", message: `${member} is not emulated` };
	}

	it.for([124, 126])(
		"should keep finished files when a job exits %i",
		async (code, { expect }) => {
			expect.assertions(5);

			const { fake, fileSystem, run } = startRun(
				[
					{
						code,
						output: [
							...fileProgress("client"),
							mark("file-result", {
								...PASSING_RESULT.testResults[0],
								snapshotWrites: {
									"ReplicatedStorage/client/__snapshots__/math.spec.snap.luau":
										"snapshot",
								},
							}),
							mark("file-start", "ReplicatedStorage/client/stuck.spec"),
							mark("test-start", "finishes", 1),
							mark("test-end", 1),
							mark("test-start", "spins forever", 2),
						],
					},
					{ jestOutput: suiteTimes([{ file: "math", runtime: 1 }], "server") },
				],
				{
					projectNames: ["client", "server"],
					testNames: ["math", "stuck", "unstarted"],
					workers: { max: 1 },
				},
			);
			const { projectResults } = await run;
			const [client, server] = projectResults;

			expect(fake.requests).toHaveLength(1);
			expect(client!.result.exitCode).toBe(1);
			expect(
				fileSystem.readFileSync(`${SNAPSHOT_DIRECTORY}/math.spec.snap.luau`, "utf8"),
			).toBe("snapshot");
			expect(client!.result.result.testResults).toMatchObject([
				{
					numPassingTests: 2,
					testFilePath: expect.stringMatching(/\/out\/client\/math.spec.luau$/),
				},
				{
					failureMessage: expect.stringContaining(
						"Last seen: ReplicatedStorage/client/stuck.spec > spins forever",
					),
					testFilePath: expect.stringMatching(/\/out\/client\/stuck.spec.luau$/),
					timedOut: true,
				},
				{
					failureMessage: expect.stringContaining(
						"ReplicatedStorage/client/unstarted.spec",
					),
					testFilePath: expect.stringMatching(/\/out\/client\/unstarted.spec.luau$/),
					timedOut: true,
				},
			]);
			expect(server!.result.exitCode).toBe(0);
		},
	);

	it("should name the file and the queued files when a beforeAll hook times out", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { run } = startRun(
			[
				{
					code: 126,
					output: [mark("file-start", "ReplicatedStorage/client/stuck.spec")],
				},
			],
			{ testNames: ["stuck", "unstarted"], workers: { max: 1 } },
		);
		const { projectResults } = await run;

		expect(projectResults[0]!.result.result.testResults).toMatchObject([
			{
				failureMessage:
					"Timed out in file load or a hook: ReplicatedStorage/client/stuck.spec",
				timedOut: true,
			},
			{
				failureMessage: "Timed out before ReplicatedStorage/client/unstarted.spec started",
				timedOut: true,
			},
		]);
	});

	it("should block a passing test that catches a Gap and leave its neighbor passing", async ({
		expect,
	}) => {
		expect.assertions(3);

		const { fileSystem, run } = startRun([
			{
				jestOutput: PASSING_RUN,
				output: [
					mark("file-start", "ReplicatedStorage/client/math.spec"),
					mark("test-start", "adds", 1),
					missing("Stats.GetTotalMemoryUsageMb"),
					missing("Stats.GetTotalMemoryUsageMb"),
					mark("test-end", 1),
					mark("test-start", "subtracts", 2),
					mark("test-end", 2),
					mark("file-end"),
				],
			},
		]);
		const result = await run;
		const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
		const stdout = vi.spyOn(console, "log").mockImplementation(() => {});

		expect(await outputRunAsync({ dependencies: { fileSystem }, result })).toBe(1);
		expect(stderr.mock.calls.flat().join("\n")).toContain(
			[
				"Blocked (1):",
				"  out/client/math.spec.luau > adds",
				"    Stats.GetTotalMemoryUsageMb  2 raises",
			].join("\n"),
		);
		expect([...stderr.mock.calls, ...stdout.mock.calls].flat().join("\n")).not.toContain(
			"@@jest-roblox-test-progress@@",
		);
	});

	function fileProgress(project: string) {
		return [
			mark("file-start", `ReplicatedStorage/${project}/math.spec`),
			mark("test-start", "adds", 1),
			mark("test-end", 1),
			mark("test-start", "subtracts", 2),
			mark("test-end", 2),
			mark("file-end"),
		];
	}

	it("should attribute an uncaught Gap to the failed test", async ({ expect }) => {
		expect.assertions(2);

		const failed = {
			...PASSING_RESULT,
			numFailedTests: 1,
			numPassedTests: 1,
			success: false,
			testResults: PASSING_RESULT.testResults.map((file) => {
				return {
					...file,
					numFailingTests: 1,
					numPassingTests: 1,
					testResults: [
						{
							...file.testResults[0],
							failureMessages: ["Stats.GetTotalMemoryUsageMb is not emulated"],
							status: "failed",
						},
						file.testResults[1],
					],
				};
			}),
		};
		const { run } = startRun([
			{
				jestOutput: JSON.stringify(failed),
				output: fileProgress("client").toSpliced(
					2,
					0,
					missing("Stats.GetTotalMemoryUsageMb"),
				),
			},
		]);
		const result = await run;

		expect(result.projectResults[0]!.result.exitCode).toBe(1);
		expect(result.projectResults[0]!.result.result.testResults[0]!.testResults).toMatchObject([
			{ fullName: "adds", gaps: { "Stats.GetTotalMemoryUsageMb": 1 } },
			{ fullName: "subtracts", gaps: {}, status: "passed" },
		]);
	});

	it.for([
		{ blocked: 4, blockedFile: "math", gapLine: 0, location: "during job setup" },
		{ blocked: 2, blockedFile: "math", gapLine: 3, location: "between tests" },
		{ blocked: 2, blockedFile: "math", gapLine: 6, location: "between file windows" },
		{ blocked: 2, blockedFile: "other", gapLine: 12, location: "after the last file window" },
	])(
		"should block $blocked tests for a Gap $location",
		async ({ blocked, blockedFile, gapLine }, { expect }) => {
			expect.assertions(3);

			const mathOutput = fileProgress("client");
			const otherOutput = mathOutput.map((line) => {
				return {
					...line,
					message: line.message.replace("/math.spec", "/other.spec"),
				};
			});
			const { fileSystem, run } = startRun(
				[
					{
						jestOutput: suiteTimes([
							{ file: "math", runtime: 1 },
							{ file: "other", runtime: 1 },
						]),
						output: [...mathOutput, ...otherOutput].toSpliced(
							gapLine,
							0,
							missing("BasePart.GetTouchingParts"),
						),
					},
				],
				{ testNames: ["math", "other"], workers: { max: 1 } },
			);
			const result = await run;
			const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
			vi.spyOn(console, "log").mockImplementation(() => {});

			expect(await outputRunAsync({ dependencies: { fileSystem }, result })).toBe(1);

			const printed = stderr.mock.calls.flat().join("\n");

			expect(printed).toContain(`Blocked (${blocked.toString()}):`);
			expect(printed).toContain(
				[
					`  out/client/${blockedFile}.spec.luau > adds`,
					"    BasePart.GetTouchingParts  1 raise",
					`  out/client/${blockedFile}.spec.luau > subtracts`,
					"    BasePart.GetTouchingParts  1 raise",
				].join("\n"),
			);
		},
	);

	it("should block tests with gaps in both projects and print one report line", async ({
		expect,
	}) => {
		expect.assertions(4);

		const { fake, fileSystem, run } = startRun(
			[
				{
					jestOutput: PASSING_RUN,
					output: [
						missing("Stats.GetTotalMemoryUsageMb"),
						missing("Stats.GetTotalMemoryUsageMb"),
						...fileProgress("client"),
					],
				},
				{
					jestOutput: PASSING_RUN.replace(
						"ReplicatedStorage/client/",
						"ReplicatedStorage/server/",
					),
					output: [missing("BasePart.GetTouchingParts"), ...fileProgress("server")],
				},
			],
			{ projectNames: ["client", "server"], version: "r-engine 0.30.1" },
		);
		const result = await run;
		const printed: Array<string> = [];
		vi.spyOn(console, "error").mockImplementation((line: string) => {
			printed.push(line);
		});
		vi.spyOn(console, "log").mockImplementation(() => {});

		const exitCode = await outputRunAsync({ dependencies: { fileSystem }, result });
		const notice =
			"r-engine 0.30.1 does not emulate these members. Update r-engine, or report them at https://github.com/Anime-Vanguards/r-engine/issues/new/choose.";

		expect(exitCode).toBe(1);
		expect(printed.slice(-2)).toStrictEqual([
			[
				"Blocked (4):",
				"  out/client/math.spec.luau > adds",
				"    Stats.GetTotalMemoryUsageMb  2 raises",
				"  out/client/math.spec.luau > subtracts",
				"    Stats.GetTotalMemoryUsageMb  2 raises",
				"  out/server/math.spec.luau > adds",
				"    BasePart.GetTouchingParts  1 raise",
				"  out/server/math.spec.luau > subtracts",
				"    BasePart.GetTouchingParts  1 raise",
			].join("\n"),
			notice,
		]);
		expect(printed.filter((line) => line === notice)).toHaveLength(1);
		expect(fake.requests).toMatchObject([{ jobs: [{}, {}] }]);
	});

	it("should fail the run as an infrastructure failure when a job has no summary", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { run } = startRun([{ noSummary: true }]);

		await expect(run).rejects.toThrow("r-engine gave job 0 no summary");
	});

	it("should fail before the run when r-engine is older than the minimum", async ({ expect }) => {
		expect.assertions(2);

		const { fake, run } = startRun([{ jestOutput: PASSING_RUN }], {
			version: "r-engine 0.26.0",
		});

		await expect(run).rejects.toThrow(
			'The r-engine backend needs r-engine 0.30.0 or newer, but "r-engine --version" printed "r-engine 0.26.0".',
		);
		expect(fake.requests).toHaveLength(0);
	});
});
