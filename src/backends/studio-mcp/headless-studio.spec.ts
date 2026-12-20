import { createFakeChild, createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import type { ChildProcessRunner } from "#src/utils/child-process.ts";
import { launchHeadlessStudio, studioMcpPath } from "./headless-studio.ts";

interface SpawnCall {
	readonly args: ReadonlyArray<string>;
	readonly command: string;
	readonly options: { stdio: Array<unknown>; windowsHide: boolean };
}

function launch() {
	const { fileSystem } = createMemoryFileSystem({ "/project/game.rbxl": "place" });
	const spawns: Array<SpawnCall> = [];
	const child = createFakeChild();
	const childProcess = fromAny<ChildProcessRunner, unknown>({
		spawn: (...call: [string, ReadonlyArray<string>, SpawnCall["options"]]) => {
			const [command, args, options] = call;
			spawns.push({ args, command, options });
			return child;
		},
	});
	const studio = launchHeadlessStudio({
		childProcess,
		fileSystem,
		placeFile: "/project/game.rbxl",
		stem: "game-run1-0",
		studioPath: "/studio/RobloxStudioBeta.exe",
		workDirectory: "/project/.jest-roblox/studio-mcp",
	});
	return { child, fileSystem, spawns, studio };
}

describe(launchHeadlessStudio, () => {
	it("should start Headless Studio on a copy of the place named for the shard", ({ expect }) => {
		expect.assertions(4);

		const { fileSystem, spawns, studio } = launch();

		expect(studio.fileName).toBe("game-run1-0.rbxl");
		expect(
			fileSystem.readFileSync("/project/.jest-roblox/studio-mcp/game-run1-0.rbxl", "utf8"),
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
	});

	it("should send the process output to a log file in the work directory", ({ expect }) => {
		expect.assertions(3);

		const { fileSystem, spawns, studio } = launch();
		const [stdin, stdout, stderr] = spawns[0]!.options.stdio;

		expect(stdin).toBe("ignore");
		expect([typeof stdout, stderr]).toStrictEqual(["number", stdout]);
		expect(fileSystem.existsSync(studio.logPath)).toBeTrue();
	});

	it("should close its handle on the log once Studio holds it", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, spawns } = launch();
		const log = Number(spawns[0]!.options.stdio[1]);

		expect(() => {
			fileSystem.closeSync(log);
		}).toThrow("EBADF");
	});

	it("should report a Studio that fails to spawn", ({ expect }) => {
		expect.assertions(2);

		const { child, studio } = launch();

		expect(studio.startError()).toBeUndefined();

		child.emit("error", new Error("spawn ENOENT"));

		expect(studio.startError()).toStrictEqual(new Error("spawn ENOENT"));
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
			studioMcpPath("/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio", "darwin"),
		).toMatch(/MacOS[/\\]StudioMCP$/);
	});
});
