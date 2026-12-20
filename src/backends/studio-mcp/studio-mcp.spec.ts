import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import {
	createFakeHeadlessHost,
	type FakeHeadlessHostOptions,
} from "#test/helpers/fake-studio-mcp.ts";
import { projectJob } from "#test/helpers/unit/project-job.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import { envelope } from "#test/helpers/unit/spec-open-cloud.ts";
import type { ChildProcessRunner } from "../../utils/child-process.ts";
import type { ParallelOption } from "../interface.ts";
import { StudioMcpBackend } from "./studio-mcp.ts";

type RunProgress = NonNullable<Parameters<StudioMcpBackend["runTestsAsync"]>[0]["progress"]>;

const STUDIO_PATH = "/roblox/version-1/RobloxStudioBeta.exe";
const JOB_INDEX = /"runnerJobIndex":(\d+)/g;

function startRun({
	foreignStudios,
	jobCount = 1,
	onScript = () => [envelope([{ jestOutput: '{"success":true}' }]), "[]"],
	parallel,
	progress,
}: Partial<FakeHeadlessHostOptions> & {
	jobCount?: number;
	parallel?: ParallelOption;
	progress?: RunProgress;
} = {}) {
	const { fileSystem } = createMemoryFileSystem({
		"/project/game.rbxl": "place",
		[STUDIO_PATH]: "studio",
	});
	const host = createFakeHeadlessHost({
		...(foreignStudios === undefined ? {} : { foreignStudios }),
		onScript,
	});
	const spawnOptions: Array<unknown> = [];
	const backend = new StudioMcpBackend({
		childProcess: fromAny<ChildProcessRunner, unknown>({
			...host.runner,
			spawn: (...[command, args, options]: [string, ReadonlyArray<string>, unknown]) => {
				spawnOptions.push(options);
				return host.runner.spawn(command, args);
			},
		}),
		environment: {},
		fileSystem,
		generateId: () => "abcdef1234",
		platform: "win32",
		studioPath: STUDIO_PATH,
	});
	const config = {
		...createResolvedConfig(),
		placeFile: "/project/game.rbxl",
		rootDir: "/project",
	};
	function job(index: number) {
		return projectJob({
			config,
			displayName: `p${index.toString()}`,
			testFiles: ["a.spec.luau"],
		});
	}

	const run = backend.runTestsAsync({
		jobs: [job(0), ...Array.from({ length: jobCount - 1 }, (_, index) => job(index + 1))],
		parallel,
		...(progress === undefined ? {} : { progress }),
		runSettings: { ...config, timeout: 120_500 },
	});
	return { backend, fileSystem, host, run, spawnOptions };
}

describe(StudioMcpBackend, () => {
	it("should return each job's entry from one Headless Studio place", async ({ expect }) => {
		expect.assertions(3);

		const { backend, run } = startRun();
		const result = await run;

		expect(backend.kind).toBe("studio-mcp");
		expect(result.rawResults).toStrictEqual([
			{ entry: { jestOutput: '{"success":true}' }, fallbackGameOutput: "[]", jobIndex: 0 },
		]);
		expect(result.timing.slots).toBe(1);
	});

	it("should start StudioMCP and Studio from the Studio install", async ({ expect }) => {
		expect.assertions(2);

		const { host, run } = startRun();
		await run;

		expect(host.spawns[0]).toStrictEqual([
			expect.stringMatching(/version-1[/\\]StudioMCP\.exe$/),
			"--stdio",
		]);
		expect(host.spawns[1]).toStrictEqual([
			STUDIO_PATH,
			"-localPlaceFile",
			expect.stringMatching(/\.jest-roblox[/\\]studio-mcp[/\\]game-abcdef12-0\.rbxl$/),
			"--headless",
		]);
	});

	it("should run StudioMCP hidden on piped stdio and drain its stderr", async ({ expect }) => {
		expect.assertions(2);

		const { host, run, spawnOptions } = startRun();
		await run;

		expect(spawnOptions[0]).toStrictEqual({
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		expect(host.proxies[0]!.child.stderr.readableFlowing).toBeTrue();
	});

	it("should report the tests stage and how long the tests ran", async ({ expect }) => {
		expect.assertions(2);

		const stages: Array<string> = [];
		const { run } = startRun({
			progress: fromPartial<RunProgress>({
				begin: (id: string) => {
					stages.push(`begin ${id}`);
					return () => {
						stages.push(`end ${id}`);
					};
				},
			}),
		});
		const result = await run;

		expect(stages).toStrictEqual(["begin tests", "end tests"]);
		expect(result.timing.executionMs).toBeLessThan(60_000);
	});

	it("should run the bucket's test script in the Edit DataModel within the timeout", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { host, run } = startRun();
		await run;
		const scriptCall = host.proxies[0]!.calls.find(({ arguments: args }) => {
			return String(args["code"]).includes("table.pack");
		});

		expect(host.studios[0]!.scripts[0]).toContain('"runnerJobIndex":0');
		expect(scriptCall!.arguments).toMatchObject({
			datamodel_type: "Edit",
			studio_id: "studio-0",
			timeout: 121,
		});
	});

	it("should close its place and StudioMCP, and leave other Studios alone", async ({
		expect,
	}) => {
		expect.assertions(3);

		const { host, run } = startRun({ foreignStudios: [{ id: "desktop", name: "game.rbxl" }] });
		await run;
		const touched = host.proxies[0]!.calls.map(({ arguments: args }) => args["studio_id"]);

		expect(host.studios.map(({ closed }) => closed)).toStrictEqual([true]);
		expect(touched).not.toContain("desktop");
		expect(host.proxies[0]!.child.stdin.writableEnded).toBeTrue();
	});

	it("should close its place and StudioMCP when the test script fails", async ({ expect }) => {
		expect.assertions(3);

		const { host, run } = startRun({ onScript: () => new Error("runner crashed") });

		await expect(run).rejects.toThrow("execute_luau failed: runner crashed");
		expect(host.studios[0]!.closed).toBeTrue();
		expect(host.proxies[0]!.child.stdin.writableEnded).toBeTrue();
	});

	it("should run each --parallel bucket on its own place copy", async ({ expect }) => {
		expect.assertions(3);

		const { host, run } = startRun({
			jobCount: 3,
			onScript: (script) => {
				const entries = Array.from(script.matchAll(JOB_INDEX), ([, index]) => {
					return { jestOutput: "{}", jobIndex: Number(index) };
				});
				return [envelope(entries), "[]"];
			},
			parallel: 2,
		});
		const result = await run;
		const places = host.spawns.slice(1).map((argv) => argv[2]);

		expect(result.timing.slots).toBe(2);
		expect(places).toStrictEqual([
			expect.stringMatching(/game-abcdef12-0\.rbxl$/),
			expect.stringMatching(/game-abcdef12-1\.rbxl$/),
		]);
		expect(host.studios.map(({ closed }) => closed)).toStrictEqual([true, true]);
	});
});
