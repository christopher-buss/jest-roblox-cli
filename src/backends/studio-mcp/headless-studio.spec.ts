import { createFakeChild, createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import process from "node:process";
import { describe, it, type TestContext, vi } from "vitest";

import type { ChildProcessRunner } from "#src/process/child-process.ts";
import { launchHeadlessStudio, studioError, studioMcpPath } from "./headless-studio.ts";

interface SpawnCall {
	readonly args: ReadonlyArray<string>;
	readonly command: string;
	readonly options: { detached: boolean; stdio: Array<unknown>; windowsHide: boolean };
}

const STUDIO_PID = 42;

function launch(
	onTestFinished: TestContext["onTestFinished"],
	platform: NodeJS.Platform = "win32",
) {
	vi.spyOn(process.stderr, "write").mockReturnValue(true);
	onTestFinished(() => {
		vi.restoreAllMocks();
	});
	const { fileSystem } = createMemoryFileSystem({ "/project/game.rbxl": "place" });
	const spawns: Array<SpawnCall> = [];
	const execs: Array<Array<string>> = [];
	const child = Object.assign(createFakeChild({ pid: STUDIO_PID }), {
		exitCode: null,
		signalCode: null,
		unref: () => {},
	});
	const childProcess = fromAny<ChildProcessRunner, unknown>({
		execFileSync: (command: string, args: ReadonlyArray<string>) => {
			execs.push([command, ...args]);
			return command === "/bin/ps"
				? `${String(STUDIO_PID)} 1 ${String(STUDIO_PID)} S /studio/RobloxStudioBeta.exe --headless\n`
				: "";
		},
		spawn: (...call: [string, ReadonlyArray<string>, SpawnCall["options"]]) => {
			const [command, args, options] = call;
			spawns.push({ args, command, options });
			return child;
		},
	});
	const studio = launchHeadlessStudio({
		childProcess,
		environment: {},
		fileSystem,
		placeFile: "/project/game.rbxl",
		platform,
		stem: "game-run1-0",
		studioPath: "/studio/RobloxStudioBeta.exe",
		workDirectory: "/project/.jest-roblox/studio-mcp",
	});
	return { child, execs, fileSystem, spawns, studio };
}

describe("headless-studio", () => {
	describe(launchHeadlessStudio, () => {
		it("should start Headless Studio on a copy of the place named for the shard", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(5);

			const { fileSystem, spawns, studio } = launch(onTestFinished);

			expect(studio.fileName).toBe("game-run1-0.rbxl");
			expect(
				fileSystem.readFileSync(
					"/project/.jest-roblox/studio-mcp/game-run1-0.rbxl",
					"utf8",
				),
			).toBe("place");
			expect(
				spawns.map(({ args, command }) => {
					return [command, ...args];
				}),
			).toStrictEqual([
				[
					"/studio/RobloxStudioBeta.exe",
					"-localPlaceFile",
					expect.stringMatching(
						/[/\\]project[/\\]\.jest-roblox[/\\]studio-mcp[/\\]game-run1-0\.rbxl$/,
					),
					"--headless",
				],
			]);
			expect(spawns[0]!.options.windowsHide).toBeTrue();
			expect(spawns[0]!.options.detached).toBeFalse();
		});

		it("should send the process output to a log file in the work directory", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			const { fileSystem, spawns, studio } = launch(onTestFinished);
			const [stdin, stdout, stderr] = spawns[0]!.options.stdio;

			expect(stdin).toBe("ignore");
			expect([typeof stdout, stderr]).toStrictEqual(["number", stdout]);
			expect(fileSystem.existsSync(studio.logPath)).toBeTrue();
		});

		it("should close its handle on the log once Studio holds it", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { fileSystem, spawns } = launch(onTestFinished);
			const log = Number(spawns[0]!.options.stdio[1]);

			expect(() => {
				fileSystem.closeSync(log);
			}).toThrow("EBADF");
		});

		it("should report a Studio that fails to spawn", async ({ expect, onTestFinished }) => {
			expect.assertions(2);

			const { child, studio } = launch(onTestFinished);

			expect(studio.stopReason()).toBeUndefined();

			child.emit("error", new Error("spawn ENOENT"));
			await studio.ended;

			expect(studio.stopReason()).toBe("failed to start: spawn ENOENT");
		});

		it.for([
			{ code: 1, reason: "exited with code 1", signal: null },
			{ code: null, reason: "exited with signal SIGKILL", signal: "SIGKILL" },
		])(
			"should report a Studio that $reason",
			async ({ code, reason, signal }, { expect, onTestFinished }) => {
				expect.assertions(1);

				const { child, studio } = launch(onTestFinished);
				child.emit("close", code, signal);
				await studio.ended;

				expect(studio.stopReason()).toBe(reason);
			},
		);

		it("should end the Studio process tree with taskkill once on Windows", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { execs, studio } = launch(onTestFinished);
			studio.kill();
			studio.kill();

			expect(execs).toStrictEqual([
				[
					String.raw`C:\Windows\System32\taskkill.exe`,
					"/PID",
					"42",
					"/FI",
					"IMAGENAME eq RobloxStudioBeta.exe",
					"/T",
					"/F",
				],
			]);
		});

		it("should leave an exited Studio alone on Windows", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const { child, execs, studio } = launch(onTestFinished);
			Object.assign(child, { exitCode: 0 });
			studio.kill();

			expect(execs).toStrictEqual([]);
		});

		it("should start Studio in its own process group and kill the group on POSIX", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { execs, spawns, studio } = launch(onTestFinished, "linux");
			studio.kill();

			expect(spawns[0]!.options.detached).toBeTrue();
			expect(execs).toContainEqual(["/bin/kill", "-KILL", "--", "-42"]);
		});
	});

	describe(studioError, () => {
		it("should name the place copy, the failure and the Studio log", ({ expect }) => {
			expect.assertions(1);

			expect(
				studioError(
					{ fileName: "game-run1-0.rbxl", logPath: "/work/game-run1-0.log" },
					"crashed.",
				),
			).toStrictEqual(
				new Error(
					"Headless Studio for game-run1-0.rbxl crashed. See the Studio log: /work/game-run1-0.log",
				),
			);
		});
	});

	describe(studioMcpPath, () => {
		it("should name StudioMCP.exe beside Studio on Windows", ({ expect }) => {
			expect.assertions(1);

			expect(studioMcpPath("C:/Roblox/version-1/RobloxStudioBeta.exe", "win32")).toMatch(
				/version-1[/\\]StudioMCP\.exe$/,
			);
		});

		it("should name StudioMCP beside Studio on macOS", ({ expect }) => {
			expect.assertions(1);

			expect(
				studioMcpPath(
					"/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio",
					"darwin",
				),
			).toMatch(/MacOS[/\\]StudioMCP$/);
		});
	});
});
