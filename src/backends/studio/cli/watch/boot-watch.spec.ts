import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { assert, describe, it, type TestContext, vi } from "vitest";

import {
	growEachPoll,
	LOGIN_LINES,
	NO_STUDIO_LOG,
	ownLogWriter,
	recordExpiries,
	SLOW_MACHINE,
	STUDIO_LOG,
	STUDIO_LOGS,
	useFakeTimeouts,
} from "#test/helpers/unit/studio-cli-logs.ts";
import { signInGateWaitMs, startBoot, updateTarget } from "./boot-watch.ts";
import type { StudioLog } from "./studio-log.ts";

function boot(
	onTestFinished: TestContext["onTestFinished"],
	{
		bootTimeout = 5000,
		launchStep,
		updateStep,
	}: {
		bootTimeout?: number;
		launchStep?: () => string;
		updateStep?: () => string | undefined;
	} = {},
) {
	useFakeTimeouts(onTestFinished);
	const { fileSystem, volume } = createMemoryFileSystem();
	const { arm, expired } = recordExpiries(() => {
		started.clear();
	});
	const started = startBoot({
		arm,
		bootTimeout,
		fileSystem,
		launchStep,
		search: STUDIO_LOG,
		updateStep,
	});
	return { expired, fileSystem, started, volume };
}

function failure(expired: ReturnType<typeof boot>["expired"], ownLog?: StudioLog): string {
	const headline = expired.mock.calls[0]![0];
	assert(typeof headline !== "string", "expected a boot headline");
	return headline.describe(ownLog);
}

describe("boot-watch", () => {
	describe(startBoot, () => {
		it("should keep waiting past the boot timeout while Studio's own log grows", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { expired, volume } = boot(onTestFinished);
			growEachPoll(ownLogWriter(volume), 14_000);

			expect(expired).not.toHaveBeenCalled();
		});

		it("should read Studio's own log text once to find it, then only stat it", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { fileSystem, volume } = boot(onTestFinished);
			const ownLog = ownLogWriter(volume);
			const reads = vi.spyOn(fileSystem, "readFileSync");
			growEachPoll(ownLog, 5000);

			expect(reads).toHaveBeenCalledOnce();
		});

		it("should fail one boot timeout after Studio's own log last grew", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { expired, volume } = boot(onTestFinished);
			growEachPoll(ownLogWriter(volume), 2000);
			vi.advanceTimersByTime(4999);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toStartWith(
				"studio-cli: Studio did not start the run, and its own log did not grow for 5000ms.\n",
			);
		});

		it("should count the time before it found Studio's own log as time without growth", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { expired, volume } = boot(onTestFinished);
			vi.advanceTimersByTime(3500);
			const ownLog = ownLogWriter(volume);
			const lastGrowth = (Date.now() - 2500) / 1000;
			volume.utimesSync(ownLog.logPath, lastGrowth, lastGrowth);
			vi.advanceTimersByTime(2499);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toStartWith(
				"studio-cli: Studio did not start the run, and its own log did not grow for 5000ms.\n",
			);
		});

		it.for([1, 8])(
			"should read each of %i other Studios' logs once however many polls run",
			(others, { expect, onTestFinished }) => {
				expect.assertions(1);

				const { fileSystem, volume } = boot(onTestFinished);
				volume.mkdirSync(STUDIO_LOGS, { recursive: true });
				for (let index = 0; index < others; index++) {
					volume.writeFileSync(
						path.join(STUDIO_LOGS, `0.751_Studio_X${String(index)}_last.log`),
						"Command line:\nStudio.exe --runScriptFile C:/other/bootstrap.server.luau\n",
					);
				}

				const reads = vi.spyOn(fileSystem, "readFileSync");
				vi.advanceTimersByTime(3000);
				growEachPoll(ownLogWriter(volume), 3000);

				expect(reads).toHaveBeenCalledTimes(others + 1);
			},
		);

		it("should stop a boot at three boot timeouts however long Studio's own log keeps growing", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			const { expired, volume } = boot(onTestFinished);
			const ownLog = ownLogWriter(volume);
			growEachPoll(ownLog, 14_000);
			ownLog.append();
			vi.advanceTimersByTime(999);

			expect(expired).not.toHaveBeenCalled();

			growEachPoll(ownLog, 60_000);

			expect(expired).toHaveBeenCalledOnce();
			expect(failure(expired)).toStartWith(
				"studio-cli: Studio did not start the run within 15000ms, the boot cap of 3 times the boot timeout, while its own log still grew.\n",
			);
		});

		it("should fail at the boot timeout when Studio's own log is not found", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { expired } = boot(onTestFinished);
			vi.advanceTimersByTime(4999);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toBe(
				[
					"studio-cli: Studio did not start the run within 5000ms.",
					NO_STUDIO_LOG,
					SLOW_MACHINE,
				].join("\n"),
			);
		});

		it("should name the launch step at the boot timeout when Studio's own log is not found", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			const { expired } = boot(onTestFinished, {
				launchStep: () => "Studio process 5 started after 9ms",
			});
			vi.advanceTimersByTime(4999);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toBe(
				[
					"studio-cli: Studio did not start the run within 5000ms.",
					NO_STUDIO_LOG,
					"  Last launch step: Studio process 5 started after 9ms.",
					SLOW_MACHINE,
				].join("\n"),
			);
			expect(failure(expired, { path: "a", text: LOGIN_LINES })).not.toContain("launch step");
		});

		it("should keep waiting for a Studio whose log is complete only after the boot timeout", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			let step = "studio-host has not taken the launch";
			const { expired, volume } = boot(onTestFinished, {
				bootTimeout: 45_000,
				launchStep: () => step,
			});
			vi.advanceTimersByTime(3250);
			step = "studio-host took the launch after 3250ms";
			vi.advanceTimersByTime(1723);
			step += "; Studio process 5 started after 1723ms";
			vi.advanceTimersByTime(34_388);
			volume.mkdirSync(STUDIO_LOGS, { recursive: true });
			volume.writeFileSync(
				path.join(STUDIO_LOGS, "0.751_Studio_A1_last.log"),
				"first line\n",
			);
			vi.advanceTimersByTime(7392);
			growEachPoll(ownLogWriter(volume), 60_000);

			expect(expired).not.toHaveBeenCalled();
		});

		it("should fail one boot timeout after the last launch step when no log is found", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			let step = "studio-host took the launch after 115ms";
			const { expired } = boot(onTestFinished, {
				bootTimeout: 45_000,
				launchStep: () => step,
			});
			vi.advanceTimersByTime(21_688);
			step = "Studio process 5 started after 21573ms";
			vi.advanceTimersByTime(45_311);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toBe(
				[
					"studio-cli: Studio did not start the run within 45000ms of its last launch step.",
					NO_STUDIO_LOG,
					"  Last launch step: Studio process 5 started after 21573ms.",
					SLOW_MACHINE,
				].join("\n"),
			);
		});

		it("should ignore the launch step from the poll that finds Studio's own log", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			let step = "not started";
			const { expired, volume } = boot(onTestFinished, { launchStep: () => step });
			vi.advanceTimersByTime(3500);
			const ownLog = ownLogWriter(volume);
			const lastGrowth = (Date.now() - 2500) / 1000;
			volume.utimesSync(ownLog.logPath, lastGrowth, lastGrowth);
			step = "seen with the log";
			vi.advanceTimersByTime(1000);
			step = "seen after the log";
			vi.advanceTimersByTime(1499);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toStartWith(
				"studio-cli: Studio did not start the run, and its own log did not grow for 5000ms.\n",
			);
		});

		it("should stop a boot at three boot timeouts however often the launch step changes", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { expired } = boot(onTestFinished, { launchStep: () => String(Date.now()) });
			vi.advanceTimersByTime(14_999);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(expired).toHaveBeenCalledOnce();
		});

		it("should not name the first Studio's launch step for the updated Studio", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { expired, started } = boot(onTestFinished, {
				launchStep: () => "Studio process 5 started",
			});
			started.restart(undefined);
			vi.advanceTimersByTime(5000);

			expect(failure(expired)).not.toContain("launch step");
		});

		it("should keep waiting when a poll read only the start of Studio's own log", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { expired, volume } = boot(onTestFinished);
			volume.mkdirSync(STUDIO_LOGS, { recursive: true });
			volume.writeFileSync(
				path.join(STUDIO_LOGS, "0.751_Studio_A1_last.log"),
				"first line\n",
			);
			vi.advanceTimersByTime(1000);
			growEachPoll(ownLogWriter(volume), 6000);

			expect(expired).not.toHaveBeenCalled();
		});

		it("should fail at the boot timeout when Studio's own log cannot be stat'd", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { expired, fileSystem, volume } = boot(onTestFinished);
			const ownLog = ownLogWriter(volume);
			const found = fileSystem.statSync(ownLog.logPath);
			vi.spyOn(fileSystem, "statSync")
				.mockThrow(new Error("EPERM"))
				.mockReturnValueOnce(found);
			growEachPoll(ownLog, 5000);

			expect(failure(expired)).toStartWith(
				"studio-cli: Studio did not start the run within 5000ms.\n",
			);
		});

		it("should name a login and the last boot step when Studio's own log shows them", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { expired } = boot(onTestFinished);
			vi.advanceTimersByTime(5000);

			expect(failure(expired, { path: "a", text: LOGIN_LINES })).toBe(
				[
					"studio-cli: Studio did not start the run within 5000ms.",
					"  Studio logged in, but did not start the run in time: a slow boot, or Studio stuck after login. Last boot step: open place (identifier = game.rbxl) [start]",
					SLOW_MACHINE,
				].join("\n"),
			);
			expect(failure(expired, { path: "a", text: "no login yet\n" })).toBe(
				[
					"studio-cli: Studio did not start the run within 5000ms.",
					"  Probable cause: Studio is not logged in. Its own log shows no login. Open Roblox Studio, log in, then run again.",
					SLOW_MACHINE,
				].join("\n"),
			);
		});

		it("should give the updated Studio its own boot window and cap, once", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { expired, started, volume } = boot(onTestFinished);
			const first = ownLogWriter(volume, "0.750_Studio_A1_last.log");
			const earlier = (Date.now() - 1000) / 1000;
			volume.utimesSync(first.logPath, earlier, earlier);
			vi.advanceTimersByTime(2500);
			started.restart("0.751.0.7511587");
			const second = ownLogWriter(volume, "0.751_Studio_B2_last.log");
			growEachPoll(second, 8000);
			started.restart(undefined);
			growEachPoll(second, 6000);
			second.append();
			vi.advanceTimersByTime(999);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toStartWith(
				"studio-cli: Studio exited to install version 0.751.0.7511587, and the updated Studio did not start the run within 15000ms, the boot cap",
			);
		});

		it("should not take the log Studio left before its update for the updated Studio's", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { expired, started, volume } = boot(onTestFinished);
			const first = ownLogWriter(volume);
			const later = (Date.now() + 60_000) / 1000;
			volume.utimesSync(first.logPath, later, later);
			vi.advanceTimersByTime(2500);
			started.restart(undefined);
			vi.advanceTimersByTime(5000);

			expect(failure(expired)).toStartWith(
				"studio-cli: Studio exited to install an update, and the updated Studio did not start the run within 5000ms.\n",
			);
		});

		it("should not take a log written before the update exit for the updated Studio's", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { expired, started, volume } = boot(onTestFinished);
			const first = ownLogWriter(volume);
			const earlier = (Date.now() - 1000) / 1000;
			volume.utimesSync(first.logPath, earlier, earlier);
			vi.advanceTimersByTime(500);
			started.restart(undefined);
			vi.advanceTimersByTime(5000);

			expect(failure(expired)).toStartWith(
				"studio-cli: Studio exited to install an update, and the updated Studio did not start the run within 5000ms.\n",
			);
		});

		it("should wait for an installer up to the boot cap and then name its log", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { expired, started } = boot(onTestFinished, { updateStep: () => {} });
			vi.advanceTimersByTime(2000);
			started.restart("0.751.0.7511608");
			vi.advanceTimersByTime(14_999);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toBe(
				[
					"studio-cli: Studio exited to install version 0.751.0.7511608, but the installer did not start the updated Studio within 15000ms.",
					`  See the newest RobloxStudioInstaller log in ${STUDIO_LOGS}.`,
					SLOW_MACHINE,
				].join("\n"),
			);
		});

		it("should give the updated Studio one boot timeout from its start to make its log", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			let step: string | undefined;
			const { expired, started } = boot(onTestFinished, { updateStep: () => step });
			started.restart(undefined);
			vi.advanceTimersByTime(6500);
			step = "updated Studio process 60 started after 6500ms";
			vi.advanceTimersByTime(5499);

			expect(expired).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(failure(expired)).toBe(
				[
					"studio-cli: Studio exited to install an update, and the updated Studio did not start the run within 5000ms of its last launch step.",
					NO_STUDIO_LOG,
					"  Last launch step: updated Studio process 60 started after 6500ms.",
					SLOW_MACHINE,
				].join("\n"),
			);
		});

		it("should arm nothing after it is cleared", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const { started } = boot(onTestFinished);
			started.clear();

			expect(vi.getTimerCount()).toBe(0);
		});
	});

	describe(signInGateWaitMs, () => {
		it("should wait out two capped boots and the graceful shutdown", ({ expect }) => {
			expect.assertions(1);

			expect(signInGateWaitMs({ bootTimeout: 45_000, gracefulShutdownTimeout: 15_000 })).toBe(
				285_000,
			);
		});
	});

	describe(updateTarget, () => {
		it("should name the version, or an update when the log names none", ({ expect }) => {
			expect.assertions(2);

			expect(updateTarget("0.751.0.7511587")).toBe("version 0.751.0.7511587");
			expect(updateTarget(undefined)).toBe("an update");
		});
	});
});
