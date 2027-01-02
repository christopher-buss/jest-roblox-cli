import { fromAny } from "@total-typescript/shoehorn";

import type { ExecFileSyncOptions } from "node:child_process";
import nodeProcess from "node:process";
import { describe, it, vi } from "vitest";

import type { ChildProcessRunner } from "../../../../process/child-process.ts";
import { killPosixStudio, killWindowsStudio } from "./process-tree.ts";

// cspell:ignore pgid
const STUDIO_PATH = "/opt/Roblox Studio/RobloxStudio";
const POSIX_OPTIONS = {
	encoding: "utf8",
	stdio: "pipe",
	timeout: 3000,
	windowsHide: true,
} satisfies ExecFileSyncOptions;

function fakeCommands() {
	const execFileSync = vi.fn<(command: string, args: Array<string>, options: unknown) => string>(
		() => "",
	);
	const childProcess = fromAny<ChildProcessRunner, unknown>({ execFileSync });
	const stderr = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
	const target = {
		childProcess,
		hasOwnGroup: false,
		isDirectChildRunning: false,
		pid: 40,
		studioPath: STUDIO_PATH,
	};
	return { childProcess, execFileSync, stderr, target };
}

describe("process-tree", () => {
	describe(killPosixStudio, () => {
		it("should kill descendants outside Studio's group even when ps lists them first", ({
			expect,
		}) => {
			expect.assertions(4);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync.mockReturnValueOnce(
				[
					"    41 43 41 S /opt/worker",
					"43 40 43 S /opt/runner",
					`40 1 9 S ${STUDIO_PATH} --task RunScript`,
					"50 1 9 S /opt/another-process",
				].join("\n"),
			);
			killPosixStudio(target);

			expect(execFileSync).toHaveBeenNthCalledWith(
				1,
				"/bin/ps",
				["-ww", "-axo", "pid=,ppid=,pgid=,state=,command="],
				POSIX_OPTIONS,
			);
			expect(execFileSync).toHaveBeenNthCalledWith(
				2,
				"/bin/kill",
				["-KILL", "--", "41"],
				POSIX_OPTIONS,
			);
			expect(
				execFileSync.mock.calls
					.filter(([file]) => file === "/bin/kill")
					.map(([, args]) => args.at(-1)),
			).toStrictEqual(["41", "43", "40"]);
			expect(stderr).toHaveBeenCalledExactlyOnceWith(
				"studio-cli: Terminated PIDs 41, 43, 40.\n",
			);
		});

		it("should kill the owned group even when ps fails", ({ expect }) => {
			expect.assertions(3);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync.mockThrowOnce(new Error("ps is unavailable"));
			killPosixStudio({ ...target, hasOwnGroup: true, isDirectChildRunning: true });

			expect(execFileSync).toHaveBeenCalledWith(
				"/bin/kill",
				["-KILL", "--", "-40"],
				POSIX_OPTIONS,
			);
			expect(stderr).toHaveBeenCalledWith(
				"studio-cli: Could not list Studio processes. Error: ps is unavailable\n",
			);
			expect(stderr).toHaveBeenCalledWith("studio-cli: Terminated process group 40.\n");
		});

		it("should leave an unlisted group alone", ({ expect }) => {
			expect.assertions(2);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync.mockReturnValueOnce("50 1 50 S /opt/unrelated");
			killPosixStudio({ ...target, hasOwnGroup: true });

			expect(stderr).not.toHaveBeenCalled();
			expect(execFileSync).not.toHaveBeenCalledWith(
				"/bin/kill",
				expect.anything(),
				expect.anything(),
			);
		});

		it("should report a failed kill without claiming the PID ended", ({ expect }) => {
			expect.assertions(1);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync
				.mockReturnValueOnce(`40 1 9 S ${STUDIO_PATH}`)
				.mockThrowOnce(new Error("Operation not permitted"));
			killPosixStudio(target);

			expect(stderr).toHaveBeenCalledExactlyOnceWith(
				"studio-cli: Could not terminate process target 40. Error: Operation not permitted\n",
			);
		});

		it("should kill a child in Studio's own group with the group signal alone", ({
			expect,
		}) => {
			expect.assertions(2);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync.mockReturnValueOnce(`40 1 40 S ${STUDIO_PATH}\n41 40 40 S /opt/worker`);
			killPosixStudio({ ...target, hasOwnGroup: true });

			expect(
				execFileSync.mock.calls
					.filter(([file]) => file === "/bin/kill")
					.map(([, args]) => args.at(-1)),
			).toStrictEqual(["-40"]);
			expect(stderr).toHaveBeenCalledExactlyOnceWith("studio-cli: Terminated PIDs 40, 41.\n");
		});

		it("should report that a Studio PID could not be stopped when both process listings fail", ({
			expect,
		}) => {
			expect.assertions(2);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync.mockThrow(new Error("ps is unavailable"));

			killPosixStudio({ ...target, hasOwnGroup: true });

			expect(execFileSync.mock.calls.map(([file]) => file)).toStrictEqual([
				"/bin/ps",
				"/bin/ps",
			]);
			expect(stderr).toHaveBeenCalledWith("studio-cli: Studio PID 40 was not stopped.\n");
		});

		it("should stop Studio if a second process listing succeeds", ({ expect }) => {
			expect.assertions(2);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync.mockThrowOnce(new Error("ps is unavailable"));
			execFileSync.mockReturnValueOnce(`40 1 40 S ${STUDIO_PATH}`);
			killPosixStudio(target);

			expect(stderr).toHaveBeenCalledWith("studio-cli: Terminated PIDs 40.\n");
			expect(stderr).not.toHaveBeenCalledWith(expect.stringContaining("was not stopped"));
		});

		it("should stop processes found after the first pass", ({ expect }) => {
			expect.assertions(1);

			const crashHandler = "/opt/Roblox Studio/RobloxCrashHandler";
			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync
				.mockReturnValueOnce(`40 1 40 S ${STUDIO_PATH}\n41 40 41 S /opt/worker`)
				.mockReturnValueOnce("")
				.mockReturnValueOnce("")
				.mockReturnValueOnce(
					[
						"40 1 40 Z [RobloxStudio] <defunct>",
						"41 40 41 S /opt/worker",
						"42 41 42 S /opt/nested-worker",
						"43 1 40 S /opt/group-worker",
						`44 1 44 S ${crashHandler} --studioPid 40`,
						`45 1 45 S ${crashHandler} --annotation=PID=40`,
						`46 1 46 S ${crashHandler} --studioPid 400`,
						`47 1 47 S ${crashHandler} --annotation=PID=400`,
						`48 1 48 S ${crashHandler}Other --annotation=PID=40`,
						"49 1 49 S /opt/unrelated",
						"50 40 50 S /opt/unverified",
					].join("\n"),
				);

			killPosixStudio(target);

			expect(stderr).toHaveBeenCalledExactlyOnceWith(
				"studio-cli: Terminated PIDs 40, 41, 42, 43, 44, 45.\n",
			);
		});

		it.for(["41 40 41 S /opt/replacement", "41 1 41 S /opt/worker", "41 40 51 S /opt/worker"])(
			"should leave a process with a changed identity alone: %s",
			(replacement, { expect }) => {
				expect.assertions(1);

				const { execFileSync, stderr, target } = fakeCommands();
				execFileSync
					.mockReturnValueOnce(`40 1 9 S ${STUDIO_PATH}\n41 40 41 S /opt/worker`)
					.mockReturnValueOnce("")
					.mockThrowOnce(new Error("No such process"))
					.mockReturnValueOnce(`${replacement}\n42 41 42 S /opt/replacement-child`);

				killPosixStudio(target);

				expect(stderr).toHaveBeenCalledExactlyOnceWith("studio-cli: Terminated PIDs 40.\n");
			},
		);

		it("should leave the children of a reused Studio PID alone", ({ expect }) => {
			expect.assertions(1);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync
				.mockReturnValueOnce(`40 1 9 S ${STUDIO_PATH}`)
				.mockThrowOnce(new Error("No such process"))
				.mockReturnValueOnce(
					"40 1 40 S /opt/replacement\n41 40 40 S /opt/replacement-child",
				);

			killPosixStudio(target);

			expect(stderr).not.toHaveBeenCalled();
		});

		it("should leave a replacement process and its group alone on the second pass", ({
			expect,
		}) => {
			expect.assertions(1);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync
				.mockReturnValueOnce(`40 1 40 S ${STUDIO_PATH}`)
				.mockReturnValueOnce("")
				.mockReturnValueOnce("40 1 40 S /opt/other\n41 40 40 S /opt/other-worker");

			killPosixStudio({ ...target, hasOwnGroup: true });

			expect(stderr).toHaveBeenCalledExactlyOnceWith("studio-cli: Terminated PIDs 40.\n");
		});

		it("should tolerate an exited process between the listing and the kill", ({ expect }) => {
			expect.assertions(1);

			const { execFileSync, stderr, target } = fakeCommands();
			execFileSync
				.mockReturnValueOnce(`40 1 9 S ${STUDIO_PATH}`)
				.mockThrowOnce(new Error("No such process"));

			killPosixStudio(target);

			expect(stderr).not.toHaveBeenCalled();
		});

		it("should retry an unchanged worker and leave unchanged unrelated rows alone", ({
			expect,
		}) => {
			expect.assertions(1);

			const { execFileSync, stderr, target } = fakeCommands();
			const worker = "41 40 41 S /opt/worker";
			const unrelated = "49 1 49 S /opt/unrelated";
			execFileSync
				.mockReturnValueOnce([`40 1 9 S ${STUDIO_PATH}`, worker, unrelated].join("\n"))
				.mockReturnValueOnce("")
				.mockThrowOnce(new Error("No such process"))
				.mockReturnValueOnce([worker, unrelated].join("\n"));

			killPosixStudio(target);

			expect(stderr).toHaveBeenCalledExactlyOnceWith("studio-cli: Terminated PIDs 40, 41.\n");
		});
	});

	describe(killWindowsStudio, () => {
		it("should log every PID that taskkill reports", ({ expect }) => {
			expect.assertions(2);

			const { childProcess, execFileSync, stderr } = fakeCommands();
			const ended = "SUCCESS: PID 41 terminated.\r\nSUCCESS: PID 40 terminated.";
			execFileSync.mockReturnValue(`${ended}\r\n`);
			killWindowsStudio(childProcess, {
				environment: {},
				pid: 40,
				studioPath: "C:/Studio/RobloxStudioBeta.exe",
			});

			expect(execFileSync).toHaveBeenCalledExactlyOnceWith(
				String.raw`C:\Windows\System32\taskkill.exe`,
				["/PID", "40", "/FI", "IMAGENAME eq RobloxStudioBeta.exe", "/T", "/F"],
				{ encoding: "latin1", stdio: "pipe", timeout: 3000, windowsHide: true },
			);
			expect(stderr).toHaveBeenCalledExactlyOnceWith("studio-cli: Terminated PIDs 41, 40.\n");
		});

		it("should keep the PIDs from a partial taskkill success", ({ expect }) => {
			expect.assertions(2);

			const { childProcess, execFileSync, stderr } = fakeCommands();
			execFileSync.mockThrowOnce(
				Object.assign(new Error("taskkill failed"), {
					status: 1,
					stdout: "\xc8: PID 41.\r\n",
				}),
			);

			killWindowsStudio(childProcess, {
				environment: {},
				pid: 40,
				studioPath: "C:/Studio/RobloxStudioBeta.exe",
			});

			expect(stderr).toHaveBeenNthCalledWith(1, "studio-cli: Terminated PIDs 41.\n");
			expect(stderr).toHaveBeenNthCalledWith(
				2,
				"studio-cli: taskkill could not stop the full process tree for Studio PID 40 (status 1).\n",
			);
		});

		it("should report a failure without command output", ({ expect }) => {
			expect.assertions(1);

			const { childProcess, execFileSync, stderr } = fakeCommands();
			execFileSync.mockThrowOnce("taskkill failed");
			killWindowsStudio(childProcess, {
				environment: {},
				pid: 40,
				studioPath: "C:/Studio/RobloxStudioBeta.exe",
			});

			expect(stderr).toHaveBeenCalledExactlyOnceWith(
				"studio-cli: taskkill failed for Studio PID 40.\n",
			);
		});

		it("should report taskkill's missing exit status after a launch error", ({ expect }) => {
			expect.assertions(1);

			const { childProcess, execFileSync, stderr } = fakeCommands();
			execFileSync.mockThrowOnce(new Error("taskkill not found"));
			killWindowsStudio(childProcess, {
				environment: {},
				pid: 40,
				studioPath: "C:/Studio/RobloxStudioBeta.exe",
			});

			expect(stderr).toHaveBeenCalledExactlyOnceWith(
				"studio-cli: taskkill could not stop the full process tree for Studio PID 40 (status unavailable).\n",
			);
		});

		it("should omit the message when taskkill finds no matching processes", ({ expect }) => {
			expect.assertions(1);

			const { childProcess, execFileSync, stderr } = fakeCommands();
			execFileSync.mockReturnValue("INFO: No tasks running with the specified criteria.\r\n");

			killWindowsStudio(childProcess, {
				environment: {},
				pid: 40,
				studioPath: "C:/Studio/RobloxStudioBeta.exe",
			});

			expect(stderr).not.toHaveBeenCalled();
		});
	});
});
