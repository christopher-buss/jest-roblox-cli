import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";

import nodeProcess from "node:process";
import { setImmediate } from "node:timers/promises";
import { assert, describe, it, type TestContext, vi } from "vitest";

import {
	createFakeHeadlessHost,
	type FakeHeadlessHostOptions,
} from "#test/helpers/fake-headless-host.ts";
import { settleAsync } from "#test/helpers/settle.ts";
import { projectJob } from "#test/helpers/unit/project-job.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import { envelope } from "#test/helpers/unit/spec-open-cloud.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { ParallelOption } from "../interface.ts";
import { StudioMcpBackend } from "./studio-mcp.ts";

type RunProgress = NonNullable<Parameters<StudioMcpBackend["runTestsAsync"]>[0]["progress"]>;

const STUDIO_PATH = "/roblox/version-1/RobloxStudioBeta.exe";
const JOB_INDEX = /"runnerJobIndex":(\d+)/g;
const WORK_DIRECTORY = "/project/.jest-roblox/studio-mcp";

async function hangAsync(): Promise<never> {
	return new Promise(() => {});
}

function watchInterrupts(onTestFinished: TestContext["onTestFinished"]) {
	const { exitCode } = nodeProcess;
	const before = nodeProcess.listeners("SIGINT");
	onTestFinished(() => {
		nodeProcess.exitCode = exitCode;
	});
	return {
		before,
		interrupt: () => {
			const listener = nodeProcess
				.listeners("SIGINT")
				.find((entry) => !before.includes(entry));
			assert(listener !== undefined);
			listener("SIGINT");
		},
	};
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function startRun({
	environment = {},
	foreignStudios,
	isAutoSelected = false,
	jobCount = 1,
	onScript = () => [envelope([{ jestOutput: '{"success":true}' }]), "[]"],
	onStudioStart,
	parallel,
	platform = "win32",
	progress,
	timeout = 120_500,
}: Partial<FakeHeadlessHostOptions> & {
	environment?: NodeJS.ProcessEnv;
	isAutoSelected?: boolean;
	jobCount?: number;
	parallel?: ParallelOption;
	platform?: NodeJS.Platform;
	progress?: RunProgress;
	timeout?: number;
} = {}) {
	const { fileSystem } = createMemoryFileSystem({
		"/project/game.rbxl": "place",
		[STUDIO_PATH]: "studio",
	});
	const host = createFakeHeadlessHost({
		...(foreignStudios === undefined ? {} : { foreignStudios }),
		...(onStudioStart === undefined ? {} : { onStudioStart }),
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
		environment,
		fileSystem,
		generateId: () => "abcdef1234",
		isAutoSelected,
		platform,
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
		runSettings: { ...config, timeout },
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
			env: {},
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		expect(host.proxies[0]!.child.stderr.readableFlowing).toBeTrue();
	});

	it("should start StudioMCP and Studio in JEST_ROBLOX_STUDIO_HOME on macOS", async ({
		expect,
	}) => {
		expect.assertions(1);

		const environment = { JEST_ROBLOX_STUDIO_HOME: "/studio-home" };
		const { run, spawnOptions } = startRun({ environment, platform: "darwin" });
		await run;
		const inStudioHome = expect.objectContaining({
			env: { ...environment, CFFIXED_USER_HOME: "/studio-home" },
		});

		expect(spawnOptions).toStrictEqual([inStudioHome, inStudioHome]);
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

	it("should kill its Studio, end StudioMCP and keep the log when the test script fails", async ({
		expect,
	}) => {
		expect.assertions(5);

		const { fileSystem, host, run } = startRun({ onScript: () => new Error("runner crashed") });

		await expect(run).rejects.toThrow("execute_luau failed: runner crashed");
		expect(host.studios.map(({ closed, ended }) => ({ closed, ended }))).toStrictEqual([
			{ closed: false, ended: true },
		]);
		expect(host.studios[0]!.child.kills).toStrictEqual(["SIGKILL"]);
		expect(host.proxies[0]!.ended).toBeTrue();
		expect(fileSystem.readdirSync(WORK_DIRECTORY)).toStrictEqual(["game-abcdef12-0.log"]);
	});

	it("should end the Studio process group on POSIX when the test script fails", async ({
		expect,
	}) => {
		expect.assertions(2);

		const write = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
		const { host, run } = startRun({
			onScript: () => new Error("runner crashed"),
			platform: "linux",
		});

		await expect(run).rejects.toThrow("runner crashed");

		write.mockRestore();

		expect(host.studios[0]!.child.kills).toStrictEqual(["SIGKILL"]);
	});

	it("should delete its place copy and log after a passing run", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, host, run } = startRun();
		await run;

		expect(fileSystem.readdirSync(WORK_DIRECTORY)).toStrictEqual([]);
		expect(host.studios[0]!.child.kills).toStrictEqual([]);
	});

	it("should pass when its place copy and log are already gone", async ({ expect }) => {
		expect.assertions(1);

		const removals: Array<() => void> = [];
		const { fileSystem, run } = startRun({
			onScript: () => {
				for (const remove of removals) {
					remove();
				}

				return [envelope([{ jestOutput: '{"success":true}' }]), "[]"];
			},
		});
		removals.push(() => {
			fileSystem.rmSync(`${WORK_DIRECTORY}/game-abcdef12-0.rbxl`);
			fileSystem.rmSync(`${WORK_DIRECTORY}/game-abcdef12-0.log`);
		});

		await expect(run).resolves.toHaveProperty("timing.slots", 1);
	});

	it("should wait for a closed Studio to exit rather than kill it", async ({ expect }) => {
		expect.assertions(2);

		const { host, run } = startRun({
			onStudioStart: (studio) => {
				studio.lingersAfterClose = true;
			},
		});

		await expect(run).resolves.toHaveProperty("timing.slots", 1);
		expect(host.studios[0]!.child.kills).toStrictEqual([]);
	});

	it("should end StudioMCP only after its killed Studio exits", async ({ expect }) => {
		expect.assertions(2);

		const mcpEndedAtStudioExit: Array<boolean> = [];
		const { host, run } = startRun({
			onScript: (_script, studio) => {
				studio.child.on("close", () => {
					mcpEndedAtStudioExit.push(host.proxies[0]!.child.stdin.writableEnded);
				});
				Object.assign(studio.child, {
					kill: (signal: NodeJS.Signals) => {
						void setImmediate().then(() => studio.child.emit("close", null, signal));
						return true;
					},
				});
				return new Error("runner crashed");
			},
		});

		await expect(run).rejects.toThrow("runner crashed");
		expect(mcpEndedAtStudioExit).toStrictEqual([false]);
	});

	it("should stop another bucket's registration wait when one bucket fails", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const listings: Array<"headless" | "unlisted"> = ["headless", "unlisted"];
		const { run } = startRun({
			jobCount: 2,
			onScript: () => new Error("runner crashed"),
			onStudioStart: (studio) => {
				studio.listing = listings.shift()!;
			},
			parallel: 2,
		});

		await expect(run.catch((err) => err)).resolves.toHaveProperty(
			"message",
			"execute_luau failed: runner crashed",
		);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should kill a passing Studio that does not close", async ({ expect }) => {
		expect.assertions(2);

		const { host, run } = startRun({
			onStudioStart: (studio) => {
				studio.refusesClose = true;
			},
		});

		await expect(run).resolves.toHaveProperty("timing.slots", 1);
		expect(host.studios[0]!.child.kills).toStrictEqual(["SIGKILL"]);
	});

	it("should keep the place copy of a Studio that outlives the kill", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		useFakeTimers(onTestFinished);
		const { fileSystem, host, run } = startRun({
			onScript: () => new Error("runner crashed"),
			onStudioStart: (studio) => {
				studio.ignoresKill = true;
			},
		});

		await expect(settleAsync(run)).resolves.toHaveProperty(
			"message",
			"execute_luau failed: runner crashed",
		);
		expect(host.proxies[0]!.ended).toBeTrue();
		expect(fileSystem.readdirSync(WORK_DIRECTORY).toSorted()).toStrictEqual([
			"game-abcdef12-0.log",
			"game-abcdef12-0.rbxl",
		]);
	});

	it("should fail with the log path when Studio exits during its tests", async ({ expect }) => {
		expect.assertions(1);

		const { run } = startRun({
			onScript: async (_script, studio) => {
				studio.child.emit("close", 3, null);
				return hangAsync();
			},
		});

		await expect(run).rejects.toThrow(
			/^Headless Studio for game-abcdef12-0\.rbxl exited with code 3 during its tests\. See the Studio log: \S+game-abcdef12-0\.log$/,
		);
	});

	it("should kill its Studio and StudioMCP and reject the run on SIGINT", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(5);

		const { before, interrupt } = watchInterrupts(onTestFinished);
		const { host, run } = startRun({
			onScript: async () => {
				interrupt();
				return hangAsync();
			},
		});

		await expect(run).rejects.toThrow("studio-mcp: the run was interrupted (SIGINT).");
		expect(host.studios[0]!.child.kills).toStrictEqual(["SIGKILL"]);
		expect(host.proxies[0]!.ended).toBeTrue();
		expect(nodeProcess.listeners("SIGINT")).toStrictEqual(before);
		expect(nodeProcess.exitCode).toBe(130);
	});

	it("should stop waiting for registration on SIGINT", async ({ expect, onTestFinished }) => {
		expect.assertions(3);

		useFakeTimers(onTestFinished);
		const { interrupt } = watchInterrupts(onTestFinished);
		const { host, run } = startRun({
			onStudioStart: (studio) => {
				studio.listing = "unlisted";
				setTimeout(interrupt, 1000);
			},
		});
		const settled = run.catch((err) => err);
		await vi.advanceTimersByTimeAsync(1000);

		await expect(settled).resolves.toHaveProperty(
			"message",
			"studio-mcp: the run was interrupted (SIGINT).",
		);
		expect(host.studios[0]!.ended).toBeTrue();
		expect(vi.getTimerCount()).toBe(0);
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

	it("should cap the execute_luau timeout at the tool's 900 s limit", async ({ expect }) => {
		expect.assertions(1);

		const { host, run } = startRun({ timeout: 1_800_000 });
		await run;
		const scriptCall = host.proxies[0]!.calls.find(({ arguments: args }) => {
			return String(args["code"]).includes("table.pack");
		});

		expect(scriptCall!.arguments["timeout"]).toBe(900);
	});

	it("should fail the run when a bucket passes the timeout", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const { host, run } = startRun({ onScript: hangAsync, timeout: 2000 });

		await expect(settleAsync(run)).resolves.toHaveProperty(
			"message",
			expect.stringMatching(
				/^Headless Studio for game-abcdef12-0\.rbxl did not finish its tests within the 2000 ms timeout\. See the Studio log: \S+game-abcdef12-0\.log$/,
			),
		);
		expect(host.studios[0]!.child.kills).toStrictEqual(["SIGKILL"]);
	});

	it("should give a slow boot the boot window, not the timeout", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { run } = startRun({
			environment: { JEST_ROBLOX_STUDIO_BOOT_TIMEOUT: "60000" },
			onStudioStart: (studio) => {
				studio.listing = "unlisted";
				setTimeout(() => {
					studio.listing = "headless";
				}, 50_000);
			},
			timeout: 2000,
		});

		await expect(settleAsync(run)).resolves.toHaveProperty("timing.slots", 1);
	});

	it("should start no other backend when a Studio that auto selected is not headless", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { host, run } = startRun({
			isAutoSelected: true,
			onStudioStart: (studio) => {
				studio.listing = "windowed";
			},
		});

		await expect(run).rejects.toThrow("To run on full Studio, use --backend studio-cli");
		expect(host.spawns).toHaveLength(2);
	});

	it("should read the boot window from JEST_ROBLOX_STUDIO_BOOT_TIMEOUT", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { run } = startRun({
			environment: { JEST_ROBLOX_STUDIO_BOOT_TIMEOUT: "3000" },
			onStudioStart: (studio) => {
				studio.listing = "unlisted";
			},
		});

		await expect(settleAsync(run)).resolves.toHaveProperty(
			"message",
			expect.stringContaining(
				"did not register with StudioMCP within the 3000 ms boot window",
			),
		);
	});
});
