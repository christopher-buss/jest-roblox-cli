import { fromPartial } from "@total-typescript/shoehorn";

import { type } from "arktype";
import { describe, it, vi } from "vitest";

import type { ProjectJob, RunSettings } from "../interface.ts";
import type { RengineLauncher } from "./process.ts";
import { RengineBackend } from "./r-engine.ts";

const SETTINGS = {
	countPhysicalCores: () => 2,
	rEnginePath: "r-engine",
	workers: { isolate: false, max: 2 },
};
const RUN_SETTINGS = fromPartial<RunSettings>({ placeFile: "game.rbxl", rootDir: "/p" });

const JOB = fromPartial<ProjectJob>({ argv: { testMatch: [] }, displayName: "a", testFiles: [] });

const requestSchema = type({ jobs: type({ harness: "string" }).array(), workers: "number" });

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
	outputs: ReadonlyArray<string> = ["{}"],
): RengineLauncher & { runs: Array<string> } {
	const runs: Array<string> = [];
	return {
		readVersion: () => version,
		runBatchAsync: async ({ input }) => {
			runs.push(input);
			const stdout = JSON.stringify({
				results: outputs.map((jestOutput, jobIndex) => {
					const envelope = JSON.stringify({ entries: [{ jestOutput, jobIndex }] });
					return {
						id: jobIndex.toString(),
						code: 0,
						summary: {
							output: [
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
		const fake = launcher("r-engine 0.27.0");
		const begin = vi.fn<(...args: Array<unknown>) => () => void>().mockReturnValue(() => {});
		const backend = new RengineBackend({
			...SETTINGS,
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
			cores: 2,
			isolate: false,
			max: "auto" as const,
			patterns: sharedPatterns,
			sizes: [2, 1],
		},
		{
			cores: 4,
			isolate: false,
			max: "50%" as const,
			patterns: sharedPatterns,
			sizes: [2, 1],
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
		},
	])(
		"should return File Groups to their project (isolate: $isolate, max: $max)",
		async ({ cores, isolate, max, patterns, sizes }, { expect }) => {
			expect.assertions(4);

			const countPhysicalCores = vi.fn<() => number>(() => cores);

			const paths = ["a/slow.spec", "a/new.spec", "a/zero.spec"];
			const fake = launcher(
				"r-engine 0.27.0",
				sizes.map(() => "{}"),
			);
			const backend = new RengineBackend({
				...SETTINGS,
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
		},
	);

	it.for([
		{ fileCounts: [2, 3, 5], groupProjects: [0, 1, 1, 2, 2, 2], max: 6, workers: 6 },
		{ fileCounts: [1, 2], groupProjects: [0, 1, 1], max: 5, workers: 3 },
	] as const)(
		"should allocate $max workers across projects with $fileCounts files",
		async ({ fileCounts, groupProjects, max, workers }, { expect }) => {
			expect.assertions(2);

			const fake = launcher(
				"r-engine 0.27.0",
				Array.from<string>({ length: workers }).fill("{}"),
			);
			const backend = new RengineBackend({
				...SETTINGS,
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
			...SETTINGS,
			launcher: launcher("r-engine 0.27.0", ["{}", "{}", "{}"]),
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

	it("should end the progress stage and time the batch", async ({ expect }) => {
		expect.assertions(2);

		const done = vi.fn<() => void>();
		vi.spyOn(Date, "now").mockReturnValueOnce(1000).mockReturnValueOnce(1250);
		const backend = new RengineBackend({
			...SETTINGS,
			launcher: launcher("r-engine 0.27.0"),
		});

		const result = await backend.runTestsAsync({
			jobs: [JOB],
			progress: fromPartial({ begin: () => done }),
			runSettings: RUN_SETTINGS,
		});

		expect(done).toHaveBeenCalledOnce();
		expect(result.timing).toStrictEqual({ executionMs: 250 });
	});

	it("should run nothing when r-engine is too old", async ({ expect }) => {
		expect.assertions(2);

		const fake = launcher("r-engine 0.26.0");
		const backend = new RengineBackend({
			...SETTINGS,
			launcher: fake,
		});

		await expect(
			backend.runTestsAsync({ jobs: [JOB], runSettings: RUN_SETTINGS }),
		).rejects.toThrow("needs r-engine 0.27.0 or newer");
		expect(fake.runs).toHaveLength(0);
	});
});
