import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { DEFAULT_CONFIG, runJestRobloxAsync } from "@isentinel/jest-roblox/api";
import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import nodeProcess from "node:process";
import { stripVTControlCharacters } from "node:util";
import { describe, it, type TestContext, vi } from "vitest";

import { outputRunAsync } from "#src/output/output.ts";
import { nodeRunSeams } from "#src/run/seams.ts";
import {
	createFakeHeadlessHost,
	type FakeHeadlessHostOptions,
	type FakeStudio,
} from "#test/helpers/fake-headless-host.ts";
import { posixPath } from "#test/helpers/posix-path.ts";
import { settleAsync } from "#test/helpers/settle.ts";

type ChildProcessRunner = NonNullable<
	Parameters<typeof runJestRobloxAsync>[0]["seams"]
>["childProcess"];

type ExecFileCallback = (error: Error | null, stdout: string, stderr: string) => void;

const ROOT = "/project";
const KEY_ROOT = posixPath(path.resolve(ROOT));
const MATH_KEY = `${KEY_ROOT}/out/client/math.luau`;
const STUDIO_PATH = "/roblox/version-1/RobloxStudioBeta.exe";
const JOB_INDEX = /"runnerJobIndex":(\d+)/g;
const REQUIREMENTS =
	"Headless Studio needs a Studio build 0.752.400.7521754 or later from the Headless Studio " +
	"channel, an account enrolled in the Headless Studio Early Access program, and Studio " +
	"signed in as the same user. See the Studio log: ";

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

function nothingAlive(host: ReturnType<typeof createFakeHeadlessHost>): boolean {
	return host.studios.every(({ ended }) => ended) && host.proxies.every(({ ended }) => ended);
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function startRun({
	cli = {},
	files = {},
	foreignStudios,
	jestOutput = jestRun(),
	onScript,
	onStudioStart,
	parallel,
	projects = ["client"],
	timeout = DEFAULT_CONFIG.timeout,
}: Partial<Pick<FakeHeadlessHostOptions, "foreignStudios" | "onScript" | "onStudioStart">> & {
	cli?: Parameters<typeof runJestRobloxAsync>[0]["cli"];
	files?: Record<string, string>;
	jestOutput?: string;
	parallel?: "auto" | number;
	projects?: ReadonlyArray<string>;
	timeout?: number;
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
		...(onStudioStart === undefined ? {} : { onStudioStart }),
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
			timeout,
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

describe("studio-mcp", () => {
	describe("studio-mcp backend", () => {
		it("should report the results of a run in one Headless Studio place", async ({
			expect,
		}) => {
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
				result.projectResults[0]!.result.result.testResults[0]!.testResults[1]!
					.failureMessages,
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
				result.projectResults[0]!.result.result.testResults[0]!.testResults[1]!
					.failureMessages,
			).toStrictEqual([failure]);
		});

		it("should close its place and touch no Studio it did not start", async ({ expect }) => {
			expect.assertions(3);

			const { host, run } = startRun({
				foreignStudios: [{ id: "desktop", name: "game.rbxl" }],
			});
			await run;
			const touched = host.proxies.flatMap(({ calls }) => {
				return calls.map(({ arguments: args }) => args["studio_id"]);
			});

			expect(host.studios.map(({ closed }) => closed)).toStrictEqual([true]);
			expect(touched).not.toContain("desktop");
			expect(host.proxies.map(({ child }) => child.stdin.writableEnded)).toStrictEqual([
				true,
			]);
		});

		it("should leave no process alive and reject the run on SIGINT", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			const { exitCode } = nodeProcess;
			onTestFinished(() => {
				nodeProcess.exitCode = exitCode;
			});
			const before = nodeProcess.listeners("SIGINT");
			const { host, run } = startRun({
				onScript: async () => {
					nodeProcess.listeners("SIGINT").find((listener) => !before.includes(listener))!(
						"SIGINT",
					);
					return new Promise(() => {});
				},
			});

			await expect(run).rejects.toThrow("studio-mcp: the run was interrupted (SIGINT).");
			expect(nothingAlive(host)).toBeTrue();
			expect(nodeProcess.listeners("SIGINT")).toStrictEqual(before);
		});

		it("should run each --parallel bucket at the same time on its own place", async ({
			expect,
		}) => {
			expect.assertions(5);

			const openPlaces: Array<number> = [];
			const filesSeen: Array<ReadonlyArray<boolean>> = [];
			const { fileSystem, host, run } = startRun({
				onScript: (script, studio) => {
					openPlaces.push(host.studios.filter(({ closed }) => !closed).length);
					const copy = host.spawns
						.flat()
						.find((argument) => argument.endsWith(studio.fileName))!;
					filesSeen.push([
						fileSystem.existsSync(copy),
						fileSystem.existsSync(copy.replace(/\.rbxl$/, ".log")),
					]);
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
			expect(places).toStrictEqual([
				expect.stringMatching(/-0\.rbxl$/),
				expect.stringMatching(/-1\.rbxl$/),
			]);
			expect(filesSeen).toStrictEqual([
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

		it("should end every place when one bucket fails", async ({ expect }) => {
			expect.assertions(3);

			const { host, run } = startRun({
				onScript: failOn("studio-1"),
				parallel: 2,
				projects: ["alpha", "beta"],
			});

			await expect(run).rejects.toThrow("runner crashed");
			expect(host.studios[1]!.child.kills).toStrictEqual(["SIGKILL"]);
			expect(nothingAlive(host)).toBeTrue();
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

			const jestOutput = runnerOutput({ coverage: { [MATH_KEY]: { s: [3] } } });
			let copies: Array<string> = [];
			const { fileSystem, host, run } = startRun({
				cli: { collectCoverage: true, coverageReporters: [] },
				files: { [`${ROOT}/out/client/math.luau`]: "return 1\n" },
				onScript: (script) => {
					copies = placeCopies(fileSystem);
					return answerJobs(script, jestOutput);
				},
			});
			const result = await run;

			expect(host.studios).toHaveLength(1);
			expect(copies).toStrictEqual([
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
			expect(fileSystem.readFileSync(snapshotPath, "utf8")).toBe(
				'return { ["adds 1"] = "4" }',
			);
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

	describe("studio-mcp startup and teardown", () => {
		it("should name the Headless Studio requirements when Studio exits before it registers", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { run } = startRun({
				onStudioStart: (studio) => {
					studio.listing = "unlisted";
					queueMicrotask(() => {
						studio.child.emit("close", 1, null);
					});
				},
			});

			await expect(run).rejects.toThrow(
				/-0\.rbxl exited with code 1 before it registered with StudioMCP\. Headless Studio needs .+ See the Studio log: \S+[/\\]\.jest-roblox[/\\]studio-mcp[/\\]\S+-0\.log$/,
			);
		});

		it("should name the Headless Studio requirements when Studio ignores --headless", async ({
			expect,
		}) => {
			expect.assertions(3);

			const { host, run } = startRun({
				onStudioStart: (studio) => {
					studio.listing = "windowed";
				},
			});

			await expect(run).rejects.toThrow(
				`is not listed as headless: this Studio build ignores --headless. ${REQUIREMENTS}`,
			);
			expect(host.studios[0]!.scripts).toStrictEqual([]);
			expect(nothingAlive(host)).toBeTrue();
		});

		it("should fail the run when the bucket passes the timeout", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useFakeTimers(onTestFinished);
			const { host, run } = startRun({
				onScript: async () => new Promise(() => {}),
				timeout: 5000,
			});

			await expect(settleAsync(run)).resolves.toHaveProperty(
				"message",
				expect.stringMatching(
					/did not finish its tests within the 5000 ms timeout\. See the Studio log: /,
				),
			);
			expect(nothingAlive(host)).toBeTrue();
		});

		it("should give a slow Studio boot the boot window, not the timeout", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useFakeTimers(onTestFinished);
			vi.stubEnv("JEST_ROBLOX_STUDIO_BOOT_TIMEOUT", "60000");
			const { run } = startRun({
				onStudioStart: (studio) => {
					studio.listing = "unlisted";
					setTimeout(() => {
						studio.listing = "headless";
					}, 30_000);
				},
				timeout: 5000,
			});

			await expect(settleAsync(run)).resolves.toHaveProperty("projectResults.length", 1);
		});
	});
});
