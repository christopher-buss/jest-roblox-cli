import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { EventEmitter } from "node:events";
import nodeProcess from "node:process";
import { assert, describe, it, type TestContext, vi } from "vitest";

import type { ChildProcessRunner } from "../../../process/child-process.ts";
import type { StudioCliProcess } from "../cli/cli-types.ts";
import { followStudioUpdate } from "./macos-update.ts";

const PLACE_FILE = "/work/place.rbxl";
const LOCK_FILE = `${PLACE_FILE}.lock`;
const RUN_SCRIPT_FILE = "/work/.jest-roblox/studio-cli/bootstrap.server.luau";
const BUNDLE = "/Users/ci/studio-home/Applications/RobloxStudio.app";
const STUDIO = `${BUNDLE}/Contents/MacOS/RobloxStudio`;
const INSTALLER_PATH = "RobloxStudioInstaller.app/Contents/MacOS/RobloxStudioInstaller";
// cspell:ignore runscriptfile
const INTENT = `-launchIntentString {"task":"RunScript","runscriptfile":"${RUN_SCRIPT_FILE}"}`;

const BUNDLED_INSTALLER = `50 1 50 S ${BUNDLE}/Contents/MacOS/${INSTALLER_PATH} ${INTENT}`;
const LATEST_INSTALLER = `51 1 51 S /Users/me/Library/Roblox/Temp/${INSTALLER_PATH} ${INTENT}`;
const FIRST_STUDIO = `40 1 40 S ${STUDIO} --task RunScript --runScriptFile ${RUN_SCRIPT_FILE}`;
const UPDATED_STUDIO = `60 1 60 S ${STUDIO} -isInstallerLaunch true ${INTENT} -parentPid 40`;
const OTHER_PROCESSES = [
	`70 1 70 S /Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio ${INTENT}`,
	`71 1 71 S ${STUDIO} --task EditFile`,
	`72 1 72 S /Applications/RobloxStudio.app/Contents/MacOS/${INSTALLER_PATH} -RobloxChannel live`,
	`73 1 73 S /usr/bin/less ${RUN_SCRIPT_FILE}`,
];

function followedStudio(onTestFinished: TestContext["onTestFinished"]) {
	vi.useFakeTimers({
		now: 1_000_000,
		toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
	});
	onTestFinished(() => {
		vi.useRealTimers();
	});
	vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
	const { fileSystem, volume } = createMemoryFileSystem({ [LOCK_FILE]: "" });
	const running = {
		canStop: true,
		rows: [BUNDLED_INSTALLER] as Array<string> | Error,
	};
	const killed: Array<string> = [];
	function stopProcess(pid: string): void {
		killed.push(pid);
		assert(running.canStop && Array.isArray(running.rows), "Operation not permitted");
		running.rows = running.rows.filter((row) => !row.startsWith(`${pid} `));
	}

	const childProcess = fromAny<ChildProcessRunner, unknown>({
		execFileSync: (file: string, args: Array<string>) => {
			if (running.rows instanceof Error) {
				throw running.rows;
			}

			if (file === "/bin/ps") {
				return [...OTHER_PROCESSES, ...running.rows].join("\n");
			}

			stopProcess(args.at(-1)!);
			return "";
		},
	});
	const firstExit = new EventEmitter<{ exit: [] }>();
	const first = {
		kill: vi.fn<() => Promise<void>>().mockResolvedValue(),
		killOnLockRelease: vi.fn<StudioCliProcess["killOnLockRelease"]>(),
		launchStep: () => "Studio process 40 started",
		onError: vi.fn<StudioCliProcess["onError"]>(),
		onExit: (listener: () => void) => {
			firstExit.on("exit", listener);
		},
	};
	const hideStudio = vi.fn<(pid: number) => void>();
	const studio = followStudioUpdate(first, {
		args: ["--task", "RunScript", "--runScriptFile", RUN_SCRIPT_FILE],
		childProcess,
		fileSystem,
		hideStudio,
		killStudio: (pid) => {
			stopProcess(pid.toString());
		},
		placeFile: PLACE_FILE,
		runScriptFile: RUN_SCRIPT_FILE,
		studioPath: STUDIO,
	});
	const onExit = vi.fn<() => void>();
	const onStudioExit = vi.fn<() => void>();
	studio.onExit(onExit);
	studio.onStudioExit!(onStudioExit);
	return {
		exitFirst: () => {
			firstExit.emit("exit");
		},
		first,
		hideStudio,
		killed,
		onExit,
		onStudioExit,
		running,
		studio,
		volume,
	};
}

describe(followStudioUpdate, () => {
	it("should hide the Studio that the installer starts and end the launch when it exits", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(8);

		const { exitFirst, hideStudio, onExit, onStudioExit, running, studio } =
			followedStudio(onTestFinished);
		exitFirst();

		expect(onStudioExit).toHaveBeenCalledOnce();

		vi.advanceTimersByTime(1000);
		running.rows = [LATEST_INSTALLER];
		vi.advanceTimersByTime(24_000);

		expect(studio.updateStep!()).toBeUndefined();
		expect(hideStudio).not.toHaveBeenCalled();

		running.rows = [UPDATED_STUDIO];
		vi.advanceTimersByTime(5000);

		expect(studio.updateStep!()).toBe("updated Studio process 60 started after 26000ms");
		expect(hideStudio).toHaveBeenCalledExactlyOnceWith(60);
		expect(onExit).not.toHaveBeenCalled();

		running.rows = [];
		vi.advanceTimersByTime(3000);

		expect(onExit).toHaveBeenCalledOnce();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should not take the first Studio for the updated one while ps still lists it", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { exitFirst, hideStudio, onExit, running } = followedStudio(onTestFinished);
		running.rows = [FIRST_STUDIO, BUNDLED_INSTALLER];
		exitFirst();
		running.rows = [BUNDLED_INSTALLER];
		vi.advanceTimersByTime(1000);

		expect(hideStudio).not.toHaveBeenCalled();
		expect(onExit).not.toHaveBeenCalled();
	});

	it("should keep looking for the updated Studio after ps fails", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { exitFirst, hideStudio, onExit, running } = followedStudio(onTestFinished);
		running.rows = [UPDATED_STUDIO];
		exitFirst();
		running.rows = new Error("ps timed out");
		vi.advanceTimersByTime(1000);

		expect(onExit).not.toHaveBeenCalled();

		running.rows = [UPDATED_STUDIO];
		vi.advanceTimersByTime(1000);

		expect(hideStudio).toHaveBeenCalledOnce();
	});

	it("should report the launch step and the errors of the first Studio", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { first, studio } = followedStudio(onTestFinished);
		const listener = vi.fn<(error: Error) => void>();
		studio.onError(listener);

		expect(studio.launchStep!()).toBe("Studio process 40 started");
		expect(first.onError).toHaveBeenCalledExactlyOnceWith(listener);
	});

	it("should stop only the updated Studio of this run", async ({ expect, onTestFinished }) => {
		expect.assertions(3);

		const { exitFirst, killed, onExit, running, studio } = followedStudio(onTestFinished);
		running.rows = [UPDATED_STUDIO];
		exitFirst();
		const stopped = studio.kill();
		await vi.advanceTimersByTimeAsync(2000);
		await stopped;

		expect(killed).toStrictEqual(["60"]);
		expect(onExit).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should stop the installer and then what it started before it stopped", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const { exitFirst, killed, running, studio } = followedStudio(onTestFinished);
		exitFirst();
		const stopped = studio.kill();
		await vi.advanceTimersByTimeAsync(500);
		running.rows = [LATEST_INSTALLER];
		await vi.advanceTimersByTimeAsync(1500);
		running.rows = [UPDATED_STUDIO];
		await vi.advanceTimersByTimeAsync(3000);
		await stopped;

		expect(killed).toStrictEqual(["50", "51", "60"]);
		expect(nodeProcess.stderr.write).toHaveBeenCalledWith(
			"studio-cli: Stopped the Studio installer, PID 50.\n",
		);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should wait for the next installer when it stops between two of them", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { exitFirst, killed, running, studio } = followedStudio(onTestFinished);
		exitFirst();
		running.rows = [];
		const stopped = studio.kill();
		await vi.advanceTimersByTimeAsync(500);
		running.rows = [LATEST_INSTALLER];
		await vi.advanceTimersByTimeAsync(3000);
		await stopped;

		expect(killed).toStrictEqual(["51"]);
	});

	it("should give up on an installer that does not stop", async ({ expect, onTestFinished }) => {
		expect.assertions(3);

		const { exitFirst, killed, running, studio } = followedStudio(onTestFinished);
		running.canStop = false;
		exitFirst();
		const stopped = studio.kill();
		await vi.advanceTimersByTimeAsync(5000);
		await stopped;

		expect(killed).toHaveLength(10);
		expect(nodeProcess.stderr.write).not.toHaveBeenCalledWith(
			"studio-cli: Stopped the Studio installer, PID 50.\n",
		);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should look again for the updated Studio after a process list that failed", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { exitFirst, killed, running, studio } = followedStudio(onTestFinished);
		running.rows = [UPDATED_STUDIO];
		exitFirst();
		running.rows = new Error("ps timed out");
		const stopped = studio.kill();
		await vi.advanceTimersByTimeAsync(0);
		running.rows = [UPDATED_STUDIO];
		await vi.advanceTimersByTimeAsync(3000);
		await stopped;

		expect(killed).toStrictEqual(["60"]);
	});

	it("should stop at once when Studio exited without an update", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { exitFirst, killed, running, studio } = followedStudio(onTestFinished);
		running.rows = [];
		exitFirst();
		await studio.kill();

		expect(killed).toStrictEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should stop the installer when the first Studio exits during the stop", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const { exitFirst, first, killed, studio } = followedStudio(onTestFinished);
		first.kill.mockImplementation(async () => {
			exitFirst();
		});
		const stopped = Promise.all([studio.kill(), studio.kill()]);
		await vi.advanceTimersByTimeAsync(3000);
		await stopped;

		expect(first.kill).toHaveBeenCalledOnce();
		expect(killed).toStrictEqual(["50"]);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should not follow a first Studio that exits after the stop", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { exitFirst, hideStudio, running, studio } = followedStudio(onTestFinished);
		running.rows = [];
		await studio.kill();
		running.rows = [UPDATED_STUDIO];
		exitFirst();

		expect(hideStudio).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should stop the updated Studio when it releases the place lock", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const { exitFirst, first, killed, running, studio, volume } =
			followedStudio(onTestFinished);
		running.rows = [UPDATED_STUDIO];
		exitFirst();
		studio.killOnLockRelease(10_000);
		await vi.advanceTimersByTimeAsync(5000);

		expect(killed).toStrictEqual([]);

		volume.rmSync(LOCK_FILE);
		await vi.advanceTimersByTimeAsync(50);

		expect(killed).toStrictEqual(["60"]);
		expect(first.killOnLockRelease).not.toHaveBeenCalled();
	});
});
