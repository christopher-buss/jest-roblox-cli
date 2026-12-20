import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { DEFAULT_CONFIG, runJestRobloxAsync } from "@isentinel/jest-roblox/api";
import { fromAny } from "@total-typescript/shoehorn";

import { stripVTControlCharacters } from "node:util";
import { describe, it, vi } from "vitest";

import { outputRunAsync } from "#src/output/output.ts";
import { nodeRunSeams } from "#src/run/seams.ts";
import { createFakeHeadlessHost, type FakeStudio } from "#test/helpers/fake-studio-mcp.ts";

type ChildProcessRunner = NonNullable<
	Parameters<typeof runJestRobloxAsync>[0]["seams"]
>["childProcess"];

type ExecFileCallback = (error: Error | null, stdout: string, stderr: string) => void;

const ROOT = "/project";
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

function startRun({
	foreignStudios,
	jestOutput = jestRun(),
	onScript,
}: {
	foreignStudios?: ReadonlyArray<{ id: string; name: string }>;
	jestOutput?: string;
	onScript?: (script: string, studio: FakeStudio) => Error | ReadonlyArray<string>;
} = {}) {
	const { fileSystem } = createMemoryFileSystem({
		[`${ROOT}/default.project.json`]: JSON.stringify({
			name: "test",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: { client: { $path: "out/client" } },
			},
		}),
		[`${ROOT}/out/client/math.spec.luau`]: "",
		[STUDIO_PATH]: "studio",
	});
	const host = createFakeHeadlessHost({
		...(foreignStudios === undefined ? {} : { foreignStudios }),
		onExecFile: (command, args, _options, callback) => {
			const argv = fromAny<ReadonlyArray<string>, unknown>(args);
			const output = argv[argv.indexOf("-o") + 1];
			if (command !== "rojo" || output === undefined) {
				throw new Error(`The fake cannot run ${String(command)} ${argv.join(" ")}`);
			}

			fileSystem.writeFileSync(output, "place");
			fromAny<ExecFileCallback, unknown>(callback)(null, "", "");
		},
		onScript:
			onScript ??
			((script) => {
				const entries = Array.from(script.matchAll(JOB_INDEX), ([, index]) => {
					return { jestOutput, jobIndex: Number(index) };
				});
				return [JSON.stringify({ entries }), "[]"];
			}),
	});
	const seams = nodeRunSeams();
	const run = runJestRobloxAsync({
		cli: { formatters: ["default"] },
		config: {
			...structuredClone(DEFAULT_CONFIG),
			backend: "studio-mcp",
			luauRoots: ["out/client"],
			projects: [
				{
					test: {
						displayName: "client",
						include: ["out/client/**/*.spec.luau"],
						outDir: "out/client",
					},
				},
			],
			rojoProject: "default.project.json",
			rootDir: ROOT,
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
});
