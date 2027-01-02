import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it, vi } from "vitest";

import {
	findStudioLog,
	listStudioLogs,
	readLoggedInBootStep,
	readUpdateExit,
	studioLogDirectory,
} from "./studio-log.ts";

const LOGS = path.resolve("/logs");
const BOOTSTRAP = "C:/repo/.jest-roblox/studio-cli/bootstrap.luau";
const LAUNCHED_AT_MS = 1_000_000;

function writeLog(
	volume: ReturnType<typeof createMemoryFileSystem>["volume"],
	{ name, mtimeMs, text }: { mtimeMs: number; name: string; text: string },
): string {
	const logPath = path.join(LOGS, name);
	volume.mkdirSync(LOGS, { recursive: true });
	volume.writeFileSync(logPath, text);
	volume.utimesSync(logPath, mtimeMs / 1000, mtimeMs / 1000);
	return logPath;
}

function search() {
	return { directory: LOGS, launchedAtMs: LAUNCHED_AT_MS, runScriptFile: BOOTSTRAP };
}

describe("studio-log", () => {
	describe(findStudioLog, () => {
		it("should pick the newest Studio log since the launch that names the bootstrap", ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem();
			const commandLine = `RobloxStudioBeta.exe --runScriptFile ${BOOTSTRAP}`;
			writeLog(volume, {
				name: "0.1_Studio_old_last.log",
				mtimeMs: 999_000,
				text: commandLine,
			});
			writeLog(volume, {
				name: "0.1_Studio_other_last.log",
				mtimeMs: 1_002_000,
				text: "other run",
			});
			writeLog(volume, {
				name: "0.1_Studio_a_last.log.bak",
				mtimeMs: 1_003_000,
				text: commandLine,
			});
			writeLog(volume, {
				name: "0.1_Studio_b_last.log",
				mtimeMs: 1_001_000,
				text: commandLine,
			});
			const newest = writeLog(volume, {
				name: "0.1_Studio_c_last.log",
				mtimeMs: 1_002_000,
				text: `${commandLine}\nlater`,
			});

			expect(findStudioLog(fileSystem, search())).toStrictEqual({
				path: newest,
				text: `${commandLine}\nlater`,
			});
		});

		it("should find a log written in the launch's own millisecond", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem();
			const text = `RobloxStudioBeta.exe --runScriptFile ${BOOTSTRAP}`;
			const logPath = writeLog(volume, {
				name: "0.1_Studio_a_last.log",
				mtimeMs: LAUNCHED_AT_MS,
				text,
			});

			expect(findStudioLog(fileSystem, search())).toStrictEqual({ path: logPath, text });
		});

		it("should skip a matching name it cannot read, with no thrown error for a missing file", ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem();
			volume.mkdirSync(path.join(LOGS, "0.1_Studio_folder_last.log"), { recursive: true });
			volume.symlinkSync(
				path.join(LOGS, "gone"),
				path.join(LOGS, "0.1_Studio_dangling_last.log"),
			);
			const stats = vi.spyOn(fileSystem, "statSync");

			expect(findStudioLog(fileSystem, { ...search(), launchedAtMs: 0 })).toBeUndefined();
			expect(stats).toHaveReturnedTimes(2);
		});

		it("should read only the logs written since the launch, however many old logs exist", ({
			expect,
		}) => {
			expect.assertions(2);

			function textReads(oldLogs: number): number {
				const { fileSystem, volume } = createMemoryFileSystem();
				for (let index = 0; index < oldLogs; index++) {
					writeLog(volume, {
						name: `0.1_Studio_old${index.toString()}_last.log`,
						mtimeMs: 900_000,
						text: BOOTSTRAP,
					});
				}

				writeLog(volume, {
					name: "0.1_Studio_a_last.log",
					mtimeMs: 1_001_000,
					text: "other",
				});
				writeLog(volume, {
					name: "0.1_Studio_b_last.log",
					mtimeMs: 1_002_000,
					text: "other",
				});
				const reads = vi.spyOn(fileSystem, "readFileSync");
				findStudioLog(fileSystem, search());
				return reads.mock.calls.length;
			}

			expect(textReads(3)).toBe(2);
			expect(textReads(300)).toBe(2);
		});

		it("should read again a log that was empty or unreadable at an earlier search", ({
			expect,
		}) => {
			expect.assertions(3);

			const { fileSystem, volume } = createMemoryFileSystem();
			const logPath = writeLog(volume, {
				name: "0.1_Studio_a_last.log",
				mtimeMs: 1_001_000,
				text: "",
			});
			const read = new Set<string>();
			const reads = vi.spyOn(fileSystem, "readFileSync");
			reads.mockThrowOnce(new Error("locked"));

			expect(findStudioLog(fileSystem, { ...search(), read })).toBeUndefined();
			expect(findStudioLog(fileSystem, { ...search(), read })).toBeUndefined();

			const text = `RobloxStudioBeta.exe --runScriptFile ${BOOTSTRAP}`;
			volume.writeFileSync(logPath, text);

			expect(findStudioLog(fileSystem, { ...search(), read })).toStrictEqual({
				path: logPath,
				text,
			});
		});

		it("should find the log however much of its header an earlier search read", ({
			expect,
		}) => {
			expect.assertions(1);

			const header = [
				"[FLog::Output] All use of Roblox services must comply with the Terms of Use.",
				"2026-12-25T11:23:03.150Z,0.150323,6da4,6,Info [FLog::StudioMain] ",
				"",
				"Command line:",
				`C:/Roblox/RobloxStudioBeta.exe --task RunScript --runScriptFile ${BOOTSTRAP} `,
				"",
			].join("\r\n");
			const missed = Array.from({ length: header.length }, (_, length) => length).filter(
				(length) => {
					const { fileSystem, volume } = createMemoryFileSystem();
					const log = { name: "0.1_Studio_a_last.log", mtimeMs: 1_001_000 };
					const read = new Set<string>();
					writeLog(volume, { ...log, text: header.slice(0, length) });
					const early = findStudioLog(fileSystem, { ...search(), read });
					writeLog(volume, { ...log, text: header });
					const late = findStudioLog(fileSystem, { ...search(), read });
					return [early, late].every((found) => found === undefined);
				},
			);

			expect(missed).toBeEmpty();
		});

		it("should find nothing and read no file when the log folder is missing or unknown", ({
			expect,
		}) => {
			expect.assertions(3);

			const { fileSystem } = createMemoryFileSystem();
			const reads = vi.spyOn(fileSystem, "readFileSync");

			expect(findStudioLog(fileSystem, search())).toBeUndefined();
			expect(
				findStudioLog(fileSystem, { ...search(), directory: undefined }),
			).toBeUndefined();
			expect(reads).not.toHaveBeenCalled();
		});
	});

	describe(listStudioLogs, () => {
		it("should list only Studio logs, whatever their age", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem();
			writeLog(volume, { name: "0.1_Studio_a_last.log", mtimeMs: 1, text: "" });
			writeLog(volume, { name: "0.1_Player_b_last.log", mtimeMs: 1, text: "" });
			writeLog(volume, { name: "0.1_Studio_c.log", mtimeMs: 1, text: "" });

			expect(listStudioLogs(fileSystem, LOGS)).toStrictEqual([
				path.join(LOGS, "0.1_Studio_a_last.log"),
			]);
		});

		it.for([
			["no folder", undefined],
			["a missing folder", path.resolve("/missing")],
		] as const)("should list nothing for %s", ([, directory], { expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			expect(listStudioLogs(fileSystem, directory)).toBeEmpty();
		});
	});

	describe(studioLogDirectory, () => {
		it("should use LOCALAPPDATA on Windows", ({ expect }) => {
			expect.assertions(3);

			expect(
				studioLogDirectory({ environment: { LOCALAPPDATA: "/local" }, platform: "win32" }),
			).toBe(path.join("/local", "Roblox", "logs"));
			expect(studioLogDirectory({ environment: {}, platform: "win32" })).toBeUndefined();
			expect(
				studioLogDirectory({ environment: { LOCALAPPDATA: "" }, platform: "win32" }),
			).toBeUndefined();
		});

		it("should use the Studio home on macOS", ({ expect }) => {
			expect.assertions(3);

			expect(
				studioLogDirectory({
					environment: {},
					homeDirectory: "/Users/a",
					platform: "darwin",
				}),
			).toBe("/Users/a/Library/Logs/Roblox");
			expect(
				studioLogDirectory({
					environment: { JEST_ROBLOX_STUDIO_HOME: "/studio-home" },
					homeDirectory: "/Users/a",
					platform: "darwin",
				}),
			).toBe("/studio-home/Library/Logs/Roblox");
			expect(studioLogDirectory({ environment: {}, platform: "linux" })).toBeUndefined();
		});
	});

	describe(readLoggedInBootStep, () => {
		const login =
			"2026-12-16T18:05:59.368Z,15.368546,1a3b0,6,Info [FLog::StudioKeyEvents] login [end][success]";
		const openPlace =
			"2026-12-16T18:06:06.700Z,22.700052,1a3b0,6,Info [FLog::StudioKeyEvents] open place (identifier = game.rbxl) [start]";

		it("should name the last boot step after a successful login", ({ expect }) => {
			expect.assertions(2);

			const text = [
				"2026-12-16T18:05:57.244Z,13.244326,1a3b0,6,Info [FLog::StudioKeyEvents] login (automatic) [start]",
				login,
				openPlace,
				"2026-12-16T18:06:11.828Z,27.828596,1a3b0,6,Info [FLog::AssetDataModelManager] Setting StudioGameStateType to StudioGameStateType_Edit",
				"2026-12-16T18:06:12.000Z,28.000000,1a3b0,6,Info [FLog::Output] other line",
			].join("\r\n");

			expect(readLoggedInBootStep({ path: "a", text })).toBe(
				"Setting StudioGameStateType to StudioGameStateType_Edit",
			);
			expect(readLoggedInBootStep({ path: "a", text: `${login}\r\n${openPlace}\r\n` })).toBe(
				"open place (identifier = game.rbxl) [start]",
			);
		});

		it("should name the login itself when no step follows it", ({ expect }) => {
			expect.assertions(1);

			expect(readLoggedInBootStep({ path: "a", text: `${login}\n` })).toBe(
				"login [end][success]",
			);
		});

		it("should find no step when the log shows no successful login", ({ expect }) => {
			expect.assertions(1);

			expect(
				readLoggedInBootStep({
					path: "a",
					text: "x,1,a,6,Info [FLog::StudioKeyEvents] login (automatic) [start]\n",
				}),
			).toBeUndefined();
		});
	});

	describe(readUpdateExit, () => {
		it("should read the version Studio exits to install", ({ expect }) => {
			expect.assertions(3);

			const update = "[FLog::Output] About to exit application due to update.";
			const check =
				"[FLog::StartupUpdateUtils] interruptWithApplicationUpdateIfAvailable - Application is currently at version 0.750.0.7502041 and channel production. Latest version 0.751.0.7511587 with guid version-9b2d1d8c74404035";

			expect(readUpdateExit({ path: "a", text: `${check}\n${update}` })).toStrictEqual({
				version: "0.751.0.7511587",
			});
			expect(readUpdateExit({ path: "a", text: update })).toStrictEqual({
				version: undefined,
			});
			expect(readUpdateExit({ path: "a", text: check })).toBeUndefined();
		});
	});
});
