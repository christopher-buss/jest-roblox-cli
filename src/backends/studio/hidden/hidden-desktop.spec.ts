import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { Buffer } from "node:buffer";
import { assert, describe, it, type TestContext, vi } from "vitest";

import { FakeHelper, type FakeHelperSpawnCall } from "#test/helpers/unit/spec-fake-helper.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";
import { launchOnHiddenDesktop } from "./hidden-desktop.ts";

const PLACE_FILE = "C:/work/place.rbxl";

function makeLaunch(
	onTestFinished: TestContext["onTestFinished"],
	studioArgs: Array<string> = ["--task", "RunScript", "C:/my place/place.rbxl"],
) {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { fileSystem } = createMemoryFileSystem();
	const helper = new FakeHelper();
	const calls: Array<FakeHelperSpawnCall> = [];
	const killProcess = vi.fn<(pid: number) => void>();
	const killCommands: Array<Array<string>> = [];
	const childProcess: ChildProcessRunner = fromAny({
		execFileSync: (
			...[file, args, options]: [string, Array<string>, { windowsHide: boolean }]
		) => {
			killCommands.push([file, ...args, `windowsHide=${String(options.windowsHide)}`]);
			killProcess(Number(args[1]));
			return "";
		},
		spawn: (
			...[file, args, options]: [string, Array<string>, FakeHelperSpawnCall["options"]]
		) => {
			calls.push({ args, file, options });
			return helper;
		},
	});
	const writeLine = vi.fn<(line: string) => void>();
	const studio = launchOnHiddenDesktop({
		args: studioArgs,
		childProcess,
		environment: {},
		fileSystem,
		placeFile: PLACE_FILE,
		studioPath: "C:/Program Files/Studio/RobloxStudioBeta.exe",
		writeLine,
	});
	const errors: Array<Error> = [];
	studio.onError((error) => {
		errors.push(error);
	});
	return { calls, errors, helper, killCommands, killProcess, studio, writeLine };
}

describe(launchOnHiddenDesktop, () => {
	it.for([
		["plain", "plain"],
		["", '""'],
		["C:/my place/a.rbxl", '"C:/my place/a.rbxl"'],
		['say "hi"', String.raw`"say \"hi\""`],
		[String.raw`C:\dir with space\\`, String.raw`"C:\dir with space\\\\"`],
		[String.raw`a\"b c`, String.raw`"a\\\"b c"`],
		[String.raw`C:\no\space`, String.raw`C:\no\space`],
	] as const)(
		"should quote the Studio argument %j as %s",
		([input, expected], { expect, onTestFinished }) => {
			expect.assertions(1);

			const { calls } = makeLaunch(onTestFinished, [input]);

			expect(calls[0]!.options.env["JEST_ROBLOX_HIDDEN_DESKTOP_COMMAND_LINE"]).toBe(
				`"C:/Program Files/Studio/RobloxStudioBeta.exe" ${expected}`,
			);
		},
	);

	it("should pass Studio to a hidden PowerShell helper through the environment", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(5);

		const { calls } = makeLaunch(onTestFinished);
		const call = calls[0]!;

		expect(call.file).toBe("pwsh");
		expect(call.args.slice(0, 3)).toStrictEqual([
			"-NoProfile",
			"-NonInteractive",
			"-EncodedCommand",
		]);
		expect(call.options).toMatchObject({
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});
		expect(call.options.env).toMatchObject({
			JEST_ROBLOX_HIDDEN_DESKTOP: "jest-roblox-studio",
			JEST_ROBLOX_HIDDEN_DESKTOP_APPLICATION: "C:/Program Files/Studio/RobloxStudioBeta.exe",
			JEST_ROBLOX_HIDDEN_DESKTOP_COMMAND_LINE:
				'"C:/Program Files/Studio/RobloxStudioBeta.exe" --task RunScript "C:/my place/place.rbxl"',
		});
		expect(Buffer.from(call.args[3]!, "base64").toString("utf16le")).not.toContain(
			"Program Files",
		);
	});

	it("should hand Studio an environment without the helper variables", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { calls } = makeLaunch(onTestFinished);

		expect(Buffer.from(calls[0]!.args[3]!, "base64").toString("utf16le")).toContain(
			"Remove-Item Env:JEST_ROBLOX_HIDDEN_DESKTOP, Env:JEST_ROBLOX_HIDDEN_DESKTOP_APPLICATION, Env:JEST_ROBLOX_HIDDEN_DESKTOP_COMMAND_LINE",
		);
	});

	it("should keep the helper alive until Studio exits", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { calls } = makeLaunch(onTestFinished);

		expect(Buffer.from(calls[0]!.args[3]!, "base64").toString("utf16le")).toContain(
			"WaitForSingleObject(information.process, 0xFFFFFFFF);",
		);
	});

	it("should report Studio's exit before the helper closes", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { helper, studio } = makeLaunch(onTestFinished);
		const onStudioExit = vi.fn<() => void>();
		assert(studio.onStudioExit !== undefined);
		studio.onStudioExit(onStudioExit);
		helper.stdout.emit("data", "4321\r\nstudio-exited\r\n");

		expect(onStudioExit).toHaveBeenCalledOnce();
	});

	it("should report Studio's exit, then live until its job is empty", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { calls } = makeLaunch(onTestFinished);
		const script = Buffer.from(calls[0]!.args[3]!, "base64").toString("utf16le");
		const wait = script.indexOf("WaitForSingleObject(information.process, 0xFFFFFFFF);");
		const marker = script.indexOf('Console.Out.WriteLine("studio-exited");');

		expect(marker).toBeGreaterThan(wait);
		expect(script.indexOf("accounting.activeProcesses > 0")).toBeGreaterThan(marker);
	});

	it("should hold Studio in a kill-on-close job before printing its PID", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(5);

		const { calls } = makeLaunch(onTestFinished);
		const script = Buffer.from(calls[0]!.args[3]!, "base64").toString("utf16le");

		expect(script).toContain("false, CreateSuspended, IntPtr.Zero");
		expect(script).toContain("info.basic.limitFlags = JobObjectLimitKillOnJobClose;");

		const assign = script.indexOf("AssignProcessToJobObject(job, information.process)");
		const resume = script.indexOf("ResumeThread(information.thread)");
		const print = script.indexOf("Console.Out.WriteLine(information.processId)");

		expect(assign).toBeGreaterThan(-1);
		expect(resume).toBeGreaterThan(assign);
		expect(print).toBeGreaterThan(resume);
	});

	it("should kill the process tree of the printed PID", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { helper, killCommands, studio } = makeLaunch(onTestFinished);
		helper.finish({ code: 0, stdout: "4321\r\n" });
		void studio.kill();

		expect(killCommands).toStrictEqual([
			[
				String.raw`C:\Windows\System32\taskkill.exe`,
				"/PID",
				"4321",
				"/FI",
				"IMAGENAME eq RobloxStudioBeta.exe",
				"/T",
				"/F",
				"windowsHide=true",
			],
		]);
	});

	it("should swallow a kill of a process that already exited", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { helper, killProcess, studio } = makeLaunch(onTestFinished);
		killProcess.mockThrow(new Error("ESRCH"));
		helper.finish({ code: 0, stdout: "9" });

		expect(() => {
			void studio.kill();
		}).not.toThrow();
	});

	it("should report a helper that exits non-zero", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { errors, helper } = makeLaunch(onTestFinished);
		helper.finish({ code: 1, stderr: "CreateDesktopW failed\r\n" });

		expect(errors.map((error) => error.message)).toStrictEqual([
			"studio-cli: hidden desktop launch failed (exit 1): CreateDesktopW failed",
		]);
	});

	it("should write a line when the helper never reports a PID", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { studio, writeLine } = makeLaunch(onTestFinished);
		void studio.kill();
		vi.advanceTimersByTime(5000);

		expect(writeLine).toHaveBeenCalledExactlyOnceWith(
			"studio-cli: hidden desktop helper did not end within 5 seconds of the kill and was stopped.",
		);
	});
});
