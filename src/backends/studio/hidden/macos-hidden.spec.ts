import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import nodeProcess from "node:process";
import { Script } from "node:vm";
import { describe, it, type TestContext, vi } from "vitest";

import { FakeHelper, type FakeHelperSpawnCall } from "#test/helpers/unit/spec-fake-helper.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";
import { findAppBundle, launchHiddenOnMacos } from "./macos-hidden.ts";

const PLACE_FILE = "/work/place.rbxl";
const BUNDLE = "/Applications/RobloxStudio.app";
const STUDIO = `${BUNDLE}/Contents/MacOS/RobloxStudio`;
const RUN_SCRIPT_FILE = "/work/.jest-roblox/studio-cli/bootstrap.server.luau";
// cspell:ignore runscriptfile
const UPDATED_STUDIO = `4400 1 4400 S ${STUDIO} -isInstallerLaunch true -launchIntentString {"runscriptfile":"${RUN_SCRIPT_FILE}"}\n`;
const CRASH_HANDLER = `${BUNDLE}/Contents/MacOS/RobloxCrashHandler`;

function makeLaunch(
	onTestFinished: TestContext["onTestFinished"],
	psOutput: Error | string = `4321 1 4321 S ${STUDIO}\n`,
) {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { fileSystem } = createMemoryFileSystem();
	const helper = Object.assign(new FakeHelper(), { unref: vi.fn<() => void>() });
	const calls: Array<FakeHelperSpawnCall> = [];
	const killCommands: Array<Array<string>> = [];
	const childProcess: ChildProcessRunner = fromAny({
		execFileSync: (...[file, args]: [string, Array<string>]) => {
			killCommands.push([file, ...args]);

			if (file !== "/bin/ps") {
				return "";
			}

			if (psOutput instanceof Error) {
				throw psOutput;
			}

			return psOutput;
		},
		spawn: (
			...[file, args, options]: [string, Array<string>, FakeHelperSpawnCall["options"]]
		) => {
			calls.push({ args, file, options });
			return helper;
		},
	});
	const studio = launchHiddenOnMacos(
		{
			args: ["-task", "RunScript", "/my place/place.rbxl"],
			childProcess,
			environment: { CFFIXED_USER_HOME: "/studio-home" },
			fileSystem,
			placeFile: PLACE_FILE,
			runScriptFile: RUN_SCRIPT_FILE,
			studioPath: STUDIO,
		},
		BUNDLE,
	);
	const errors: Array<Error> = [];
	studio.onError((error) => {
		errors.push(error);
	});
	const onExit = vi.fn<() => void>();
	const onStudioExit = vi.fn<() => void>();
	studio.onExit(onExit);
	studio.onStudioExit?.(onStudioExit);
	return { calls, errors, helper, killCommands, onExit, onStudioExit, studio };
}

describe("macos-hidden", () => {
	describe(findAppBundle, () => {
		it.for([
			[`${BUNDLE}/Contents/MacOS/RobloxStudioBeta`, BUNDLE],
			[
				"/Users/me/My Apps/Studio.app/Contents/MacOS/RobloxStudioBeta",
				"/Users/me/My Apps/Studio.app",
			],
			["/opt/studio/RobloxStudioBeta", undefined],
			[`${BUNDLE}/Contents/Resources/RobloxStudioBeta`, undefined],
		] as const)("should find the bundle of %s", ([studioPath, expected], { expect }) => {
			expect.assertions(1);

			expect(findAppBundle(studioPath)).toBe(expected);
		});
	});

	describe(launchHiddenOnMacos, () => {
		it("should pass the bundle and argv to a JXA helper through the environment", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(4);

			const { calls } = makeLaunch(onTestFinished);
			const call = calls[0]!;

			expect(call.file).toBe("osascript");
			expect(call.args.slice(0, 3)).toStrictEqual(["-l", "JavaScript", "-e"]);
			expect(call.options).toMatchObject({
				detached: true,
				env: {
					CFFIXED_USER_HOME: "/studio-home",
					JEST_ROBLOX_MACOS_ARGS: '["-task","RunScript","/my place/place.rbxl"]',
					JEST_ROBLOX_MACOS_BUNDLE: BUNDLE,
				},
				stdio: ["ignore", "pipe", "pipe"],
				windowsHide: true,
			});
			expect(call.args[3]).not.toContain("RobloxStudio");
		});

		it("should launch without activation, as a new instance, off the recent list, and keep Studio hidden", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(4);

			const script = makeLaunch(onTestFinished).calls[0]!.args[3]!;

			expect(script).toContain("0x200 | 0x80000 | 0x100,");
			expect(script).not.toContain("$.NSWorkspaceLaunchWith");
			expect(script).toContain("!app.isHidden && !app.isActive");
			expect(script).toContain("while (!app.isTerminated)");
		});

		it("should hand Studio an environment without the helper variables", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			const script = makeLaunch(onTestFinished).calls[0]!.args[3]!;

			expect(script).toContain(
				'studioEnvironment.removeObjectForKey("JEST_ROBLOX_MACOS_ARGS");',
			);
			expect(script).toContain(
				'studioEnvironment.removeObjectForKey("JEST_ROBLOX_MACOS_BUNDLE");',
			);
			expect(script).toContain(
				"configuration.setObjectForKey(studioEnvironment, $.NSWorkspaceLaunchConfigurationEnvironment);",
			);
		});

		it("should hide the updated Studio through a second JXA helper", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(6);

			const { calls, helper, onExit, onStudioExit } = makeLaunch(
				onTestFinished,
				UPDATED_STUDIO,
			);
			helper.finish({ code: 0, stdout: "4321\n" });

			expect(onStudioExit).toHaveBeenCalledOnce();
			expect(onExit).not.toHaveBeenCalled();
			expect(calls[1]).toStrictEqual({
				args: ["-l", "JavaScript", "-e", expect.any(String)],
				file: "osascript",
				options: {
					detached: true,
					env: { CFFIXED_USER_HOME: "/studio-home", JEST_ROBLOX_MACOS_PID: "4400" },
					stdio: fromAny("ignore"),
					windowsHide: true,
				},
			});
			expect(calls[1]!.args[3]).toContain(
				'environment.objectForKey("JEST_ROBLOX_MACOS_PID")',
			);
			expect(calls[1]!.args[3]).toContain("!app.isHidden && !app.isActive");
			expect(helper.unref).toHaveBeenCalledOnce();
		});

		it("should keep the run when it cannot hide the updated Studio", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const log = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
			const { errors, helper } = makeLaunch(onTestFinished, UPDATED_STUDIO);
			helper.finish({ code: 0, stdout: "4321\n" });
			helper.emit("error", new Error("spawn osascript ENOENT"));

			expect(errors).toStrictEqual([]);
			expect(log).toHaveBeenCalledWith(
				"studio-cli: Could not hide the updated Studio. spawn osascript ENOENT\n",
			);
		});

		it("should hand osascript scripts that parse as JavaScript", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { calls, helper } = makeLaunch(onTestFinished, UPDATED_STUDIO);
			helper.finish({ code: 0, stdout: "4321\n" });

			expect(() => new Script(calls[0]!.args[3]!)).not.toThrow();
			expect(() => new Script(calls[1]!.args[3]!)).not.toThrow();
		});

		it("should kill Studio and its detached crash handler and log their PIDs", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const log = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
			const { helper, killCommands, studio } = makeLaunch(
				onTestFinished,
				[
					`4321 1 4321 S ${STUDIO}`,
					`4322 1 4320 S ${CRASH_HANDLER} --annotation=PID=4321 --handshake-fd=4`,
					`5000 1 5000 S ${STUDIO}`,
					`5001 1 4999 S ${CRASH_HANDLER} --annotation=PID=5000 --handshake-fd=4`,
				].join("\n"),
			);
			helper.stdout.emit("data", "4321\n");
			void studio.kill();

			expect(killCommands.filter(([file]) => file === "/bin/kill")).toStrictEqual([
				["/bin/kill", "-KILL", "--", "-4321"],
				["/bin/kill", "-KILL", "--", "4322"],
			]);
			expect(log).toHaveBeenCalledWith("studio-cli: Terminated PIDs 4321, 4322.\n");
		});

		it("should SIGKILL a Studio PID after the helper died", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const { helper, killCommands, studio } = makeLaunch(onTestFinished);
			helper.stdout.emit("data", "4321\n");
			helper.signalCode = "SIGINT";
			void studio.kill();

			expect(killCommands.map(([file]) => file)).toStrictEqual([
				"/bin/ps",
				"/bin/kill",
				"/bin/ps",
			]);
		});

		it("should report the PID and command when ps names another program", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const log = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
			const { helper, killCommands, studio } = makeLaunch(
				onTestFinished,
				`4321 1 4321 S ${STUDIO}Other\n`,
			);
			helper.stdout.emit("data", "4321\n");
			void studio.kill();

			expect(killCommands.map(([file]) => file)).toStrictEqual(["/bin/ps"]);
			expect(log).toHaveBeenCalledWith(
				`studio-cli: Studio PID 4321 was not stopped. Unexpected command: ${STUDIO}Other\n`,
			);
		});

		it("should not kill a PID that no longer exists", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const { helper, killCommands, studio } = makeLaunch(
				onTestFinished,
				"4322 1 4321 S /usr/bin/unrelated\n",
			);
			helper.stdout.emit("data", "4321\n");
			void studio.kill();

			expect(killCommands.map(([file]) => file)).toStrictEqual(["/bin/ps", "/bin/ps"]);
		});

		it("should report the Studio PID when both process listings fail", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const log = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
			const { helper, killCommands, studio } = makeLaunch(
				onTestFinished,
				new Error("ps unavailable"),
			);
			helper.stdout.emit("data", "4321\n");
			void studio.kill();

			expect(killCommands.map(([file]) => file)).toStrictEqual(["/bin/ps", "/bin/ps"]);
			expect(log).toHaveBeenLastCalledWith("studio-cli: Studio PID 4321 was not stopped.\n");
		});

		it("should wait for the Studio PID if cleanup starts during launch", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { helper, killCommands, studio } = makeLaunch(onTestFinished);
			void studio.kill();

			expect(killCommands).toStrictEqual([]);

			helper.stdout.emit("data", "4321\n");

			expect(killCommands.map(([file]) => file)).toStrictEqual([
				"/bin/ps",
				"/bin/kill",
				"/bin/ps",
			]);
		});

		it("should report a launch the helper could not make", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const { errors, helper } = makeLaunch(onTestFinished);
			helper.exitCode = 1;
			helper.finish({
				code: 1,
				stderr: "execution error: Error: The application cannot be opened. (-1)\n",
			});

			expect(errors.map((error) => error.message)).toStrictEqual([
				"studio-cli: macOS hidden launch failed (exit 1): execution error: Error: The application cannot be opened. (-1)",
			]);
		});
	});
});
