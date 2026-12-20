import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { DEFAULT_CONFIG, runJestRobloxAsync } from "@isentinel/jest-roblox/api";
import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { describe, it, vi } from "vitest";

import { outputRunAsync } from "#src/output/output.ts";
import { nodeRunSeams } from "#src/run/seams.ts";
import { createFakeHeadlessHost, type FakeStudio } from "#test/helpers/fake-studio-mcp.ts";
import { posixPath } from "#test/helpers/posix-path.ts";

type ChildProcessRunner = NonNullable<
	Parameters<typeof runJestRobloxAsync>[0]["seams"]
>["childProcess"];

type ExecFileCallback = (error: Error | null, stdout: string, stderr: string) => void;

const ROOT = "/project";
const KEY_ROOT = posixPath(path.resolve(ROOT));
const MATH_KEY = `${KEY_ROOT}/out/client/math.luau`;
const STUDIO_PATH = "/roblox/version-1/RobloxStudioBeta.exe";
const JOB_INDEX = /"runnerJobIndex":(\d+)/g;

function testResult(title: string, failureMessages: ReadonlyArray<string> = []) {
	return {
		ancestorTitles: [],
		failureMessages,
		fullName: title,
		status: failureMessages.length === 0 ? "passed" : "failed",
		title,
	};
}

function jestRun(failureMessage?: string): string {
	const failed = failureMessage === undefined ? 0 : 1;
	return JSON.stringify({
		numFailedTests: failed,
		numPassedTests: 2 - failed,
		numPendingTests: 0,
		numTotalTests: 2,
		startTime: 0,
		success: failed === 0,
		testResults: [
			{
				numFailingTests: failed,
				numPassingTests: 2 - failed,
				numPendingTests: 0,
				testFilePath: "ReplicatedStorage/client/math.spec",
				testResults: [
					testResult("adds"),
					testResult("subtracts", failureMessage === undefined ? [] : [failureMessage]),
				],
			},
		],
	});
}

function answerJobs(script: string, jestOutput: string): ReadonlyArray<string> {
	const entries = Array.from(script.matchAll(JOB_INDEX), ([, index]) => {
		return { jestOutput, jobIndex: Number(index) };
	});
	return [JSON.stringify({ entries }), "[]"];
}

function failOn(
	failingId: string,
): (script: string, studio: FakeStudio) => Error | ReadonlyArray<string> {
	return (script, studio) => {
		return studio.id === failingId
			? new Error("runner crashed")
			: answerJobs(script, jestRun());
	};
}

function startRun({
	cli = {},
	files = {},
	foreignStudios,
	jestOutput = jestRun(),
	onScript,
	parallel,
	projects = ["client"],
}: {
	cli?: Parameters<typeof runJestRobloxAsync>[0]["cli"];
	files?: Record<string, string>;
	foreignStudios?: ReadonlyArray<{ id: string; name: string }>;
	jestOutput?: string;
	onScript?: (script: string, studio: FakeStudio) => Error | ReadonlyArray<string>;
	parallel?: "auto" | number;
	projects?: ReadonlyArray<string>;
} = {}) {
	const { fileSystem } = createMemoryFileSystem({
		[`${ROOT}/default.project.json`]: JSON.stringify({
			name: "test",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: Object.fromEntries(
					projects.map((name) => [name, { $path: `out/${name}` }]),
				),
			},
		}),
		...Object.fromEntries(projects.map((name) => [`${ROOT}/out/${name}/math.spec.luau`, ""])),
		[STUDIO_PATH]: "studio",
		...files,
	});
	const host = createFakeHeadlessHost({
		...(foreignStudios === undefined ? {} : { foreignStudios }),
		onExecFile: (command, args, _options, callback) => {
			const argv = fromAny<ReadonlyArray<string>, unknown>(args);
			const output = argv[argv.indexOf("-o") + 1];
			if (command !== "rojo" || output === undefined) {
				throw new Error(`The fake cannot run ${String(command)} ${argv.join(" ")}`);
			}

			fileSystem.writeFileSync(output, fileSystem.readFileSync(argv[1] ?? "", "utf8"));
			fromAny<ExecFileCallback, unknown>(callback)(null, "", "");
		},
		onScript: onScript ?? ((script) => answerJobs(script, jestOutput)),
	});
	const seams = nodeRunSeams();
	const run = runJestRobloxAsync({
		cli: { formatters: ["default"], ...cli },
		config: {
			...structuredClone(DEFAULT_CONFIG),
			backend: "studio-mcp",
			luauRoots: projects.map((name) => `out/${name}`),
			...(parallel === undefined ? {} : { parallel }),
			projects: projects.map((name) => {
				return {
					test: {
						displayName: name,
						include: [`out/${name}/**/*.spec.luau`],
						outDir: `out/${name}`,
					},
				};
			}),
			rojoProject: "default.project.json",
			rootDir: KEY_ROOT,
			studioPath: STUDIO_PATH,
			testMatch: ["**/*.spec.luau"],
		},
		fileSystem,
		seams: {
			...seams,
			childProcess: fromAny<ChildProcessRunner, unknown>(host.runner),
			tsconfigReader: () => null,
		},
	});
	return { fileSystem, host, run };
}

describe("studio-mcp backend", () => {
	it("should report the results of a run in one Headless Studio place", async ({ expect }) => {
		expect.assertions(3);

		const { fileSystem, host, run } = startRun();
		const result = await run;
		const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
		const exitCode = await outputRunAsync({ dependencies: { fileSystem }, result });

		expect(host.studios).toHaveLength(1);
		expect(exitCode).toBe(0);
		expect(stripVTControlCharacters(stdout.mock.calls.flat().join("\n"))).toMatch(
			/Tests\s+2 passed/,
		);
	});

	it("should report a failing test with the run's failure exit", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, run } = startRun({ jestOutput: jestRun("expected 1 to be 2") });
		const result = await run;
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});

		await expect(outputRunAsync({ dependencies: { fileSystem }, result })).resolves.toBe(1);
		expect(
			result.projectResults[0]!.result.result.testResults[0]!.testResults[1]!.failureMessages,
		).toStrictEqual(["expected 1 to be 2"]);
	});

	it("should read a result larger than one execute_luau answer completely", async ({
		expect,
	}) => {
		expect.assertions(1);

		const failure = `${"x".repeat(150_000)} end`;
		const { run } = startRun({ jestOutput: jestRun(failure) });
		const result = await run;

		expect(
			result.projectResults[0]!.result.result.testResults[0]!.testResults[1]!.failureMessages,
		).toStrictEqual([failure]);
	});

	it("should close its place and touch no Studio it did not start", async ({ expect }) => {
		expect.assertions(3);

		const { host, run } = startRun({ foreignStudios: [{ id: "desktop", name: "game.rbxl" }] });
		await run;
		const touched = host.proxies.flatMap(({ calls }) => {
			return calls.map(({ arguments: args }) => args["studio_id"]);
		});

		expect(host.studios.map(({ closed }) => closed)).toStrictEqual([true]);
		expect(touched).not.toContain("desktop");
		expect(host.proxies.map(({ child }) => child.stdin.writableEnded)).toStrictEqual([true]);
	});

	it("should close its place when the test script raises an error", async ({ expect }) => {
		expect.assertions(2);

		const { host, run } = startRun({ onScript: () => new Error("runner crashed") });

		await expect(run).rejects.toThrow("runner crashed");
		expect(host.studios.map(({ closed }) => closed)).toStrictEqual([true]);
	});

	it("should run each --parallel bucket at the same time on its own place", async ({
		expect,
	}) => {
		expect.assertions(4);

		const openPlaces: Array<number> = [];
		const { fileSystem, host, run } = startRun({
			onScript: (script) => {
				openPlaces.push(host.studios.filter(({ closed }) => !closed).length);
				return answerJobs(script, jestRun());
			},
			parallel: 2,
			projects: ["alpha", "beta", "gamma"],
		});
		const result = await run;
		const places = host.spawns
			.filter((argv) => argv.includes("--headless"))
			.map((argv) => argv[argv.indexOf("-localPlaceFile") + 1]!);

		expect(result.projectResults).toHaveLength(3);
		expect(openPlaces).toStrictEqual([2, 2]);
		expect(host.studios.map(({ scripts }) => scripts.length)).toStrictEqual([1, 1]);
		expect(
			places.map((place) => {
				return [
					fileSystem.existsSync(place),
					fileSystem.existsSync(place.replace(/\.rbxl$/, ".log")),
				];
			}),
		).toStrictEqual([
			[true, true],
			[true, true],
		]);
	});

	it("should start at most one place for each project", async ({ expect }) => {
		expect.assertions(1);

		const { host, run } = startRun({ parallel: 5, projects: ["alpha", "beta"] });
		await run;

		expect(host.studios.map(({ closed }) => closed)).toStrictEqual([true, true]);
	});

	it("should cap --parallel auto at three places", async ({ expect }) => {
		expect.assertions(2);

		const { host, run } = startRun({
			parallel: "auto",
			projects: ["alpha", "beta", "gamma", "delta"],
		});
		const result = await run;

		expect(result.projectResults).toHaveLength(4);
		expect(host.studios.map(({ closed }) => closed)).toStrictEqual([true, true, true]);
	});

	it("should close every place when one bucket fails", async ({ expect }) => {
		expect.assertions(2);

		const { host, run } = startRun({
			onScript: failOn("studio-1"),
			parallel: 2,
			projects: ["alpha", "beta"],
		});

		await expect(run).rejects.toThrow("runner crashed");
		expect(host.studios.map(({ closed }) => closed)).toStrictEqual([true, true]);
	});
});

describe("studio-mcp run artifacts", () => {
	function runnerOutput(runner: object): string {
		return JSON.stringify({ runner, success: true, value: JSON.parse(jestRun()) });
	}

	function placeCopies(fileSystem: ReturnType<typeof startRun>["fileSystem"]): Array<string> {
		const directory = `${ROOT}/.jest-roblox/studio-mcp`;
		return fileSystem
			.readdirSync(directory)
			.map(String)
			.filter((name) => name.endsWith(".rbxl"))
			.map((name) => fileSystem.readFileSync(`${directory}/${name}`, "utf8"));
	}

	it("should run a coverage run in a copy of the Coverage-Instrumented Place", async ({
		expect,
	}) => {
		expect.assertions(4);

		const { fileSystem, host, run } = startRun({
			cli: { collectCoverage: true, coverageReporters: [] },
			files: { [`${ROOT}/out/client/math.luau`]: "return 1\n" },
			jestOutput: runnerOutput({ coverage: { [MATH_KEY]: { s: [3] } } }),
		});
		const result = await run;

		expect(host.studios).toHaveLength(1);
		expect(placeCopies(fileSystem)).toStrictEqual([
			expect.stringContaining('"$path": "../coverage/out/client"'),
		]);
		expect(result.projectResults[0]!.result.coverageData).toStrictEqual({
			[MATH_KEY]: { s: { "1": 3 } },
		});
		expect(Object.keys(result.coverage!.units[0]!.universe.files)).toStrictEqual([
			expect.stringMatching(/out\/client\/math\.luau$/),
		]);
	});

	it("should write the snapshots a run updates to disk", async ({ expect }) => {
		expect.assertions(2);

		const snapshotPath = `${ROOT}/out/client/__snapshots__/math.spec.snap.luau`;
		const { fileSystem, host, run } = startRun({
			cli: { updateSnapshot: true },
			files: { [snapshotPath]: 'return { ["adds 1"] = "3" }' },
			jestOutput: runnerOutput({
				snapshotWrites: {
					"ReplicatedStorage/client/__snapshots__/math.spec.snap.luau":
						'return { ["adds 1"] = "4" }',
				},
			}),
		});
		await run;

		expect(host.studios[0]!.scripts[0]).toContain('"updateSnapshot":true');
		expect(fileSystem.readFileSync(snapshotPath, "utf8")).toBe('return { ["adds 1"] = "4" }');
	});

	it("should write the Game Output the place captured", async ({ expect }) => {
		expect.assertions(1);

		const gameOutputPath = `${ROOT}/game-output.json`;
		const entry = { message: "game log probe", messageType: 0, timestamp: 1 };
		const { fileSystem, run } = startRun({
			cli: { gameOutput: gameOutputPath },
			onScript: (script) => {
				const entries = Array.from(script.matchAll(JOB_INDEX), ([, index]) => {
					return {
						gameOutput: JSON.stringify([entry]),
						jestOutput: jestRun(),
						jobIndex: Number(index),
					};
				});
				return [JSON.stringify({ entries }), "[]"];
			},
		});
		const result = await run;
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		await outputRunAsync({ dependencies: { fileSystem }, result });

		expect(JSON.parse(fileSystem.readFileSync(gameOutputPath, "utf8"))).toStrictEqual([
			{ entries: [entry], project: "client" },
		]);
	});
});
