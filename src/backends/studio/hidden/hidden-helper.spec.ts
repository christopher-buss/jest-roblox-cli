import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import process from "node:process";
import { describe, it, type TestContext, vi } from "vitest";

import { FakeHelper } from "#test/helpers/unit/spec-fake-helper.ts";
import { launchThroughHelper, STUDIO_EXITED_MARKER } from "./hidden-helper.ts";

const PLACE_FILE = "C:/work/place.rbxl";

function makeLaunch({ hasLineWriter = true, reportsStudioExit = true } = {}) {
	const { fileSystem, volume } = createMemoryFileSystem({ [`${PLACE_FILE}.lock`]: "" });
	const helper = new FakeHelper();
	const killProcess = vi.fn<(pid: number) => void>();
	const writeLine = vi.fn<(line: string) => void>();
	const studio = launchThroughHelper({
		fileSystem,
		killStudio: killProcess,
		label: "test helper",
		placeFile: PLACE_FILE,
		reportsStudioExit,
		spawnHelper: () => fromAny(helper),
		writeLine: hasLineWriter ? writeLine : undefined,
	});
	const errors: Array<Error> = [];
	studio.onError((error) => {
		errors.push(error);
	});
	const onExit = vi.fn<() => void>();
	studio.onExit(onExit);
	const onStudioExit = vi.fn<() => void>();
	studio.onStudioExit?.(onStudioExit);
	return {
		errors,
		fileSystem,
		helper,
		killProcess,
		onExit,
		onStudioExit,
		studio,
		volume,
		writeLine,
	};
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

describe(launchThroughHelper, () => {
	it.for([
		["1234\r\n", 1234],
		["  42 \n", 42],
		["noise\r\n77\r\n", 77],
	] as const)("should take the PID from stdout %j", ([stdout, expected], { expect }) => {
		expect.assertions(1);

		const { helper, killProcess, studio } = makeLaunch();
		helper.stdout.emit("data", stdout);
		void studio.kill();

		expect(killProcess).toHaveBeenCalledExactlyOnceWith(expected);
	});

	it.for(["0\n", "12 34\n", "-5\n", "Exception: boom\n"])(
		"should not take %j as a PID",
		(stdout, { expect }) => {
			expect.assertions(1);

			const { helper, killProcess, studio } = makeLaunch();
			helper.stdout.emit("data", stdout);
			void studio.kill();

			expect(killProcess).not.toHaveBeenCalled();
		},
	);

	it("should tell when Studio's process started", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const { helper, studio } = makeLaunch();

		expect(studio.launchStep!()).toBe("the test helper helper has not started Studio");

		vi.advanceTimersByTime(1200);
		helper.stdout.emit("data", "123\n");
		vi.advanceTimersByTime(500);

		expect(studio.launchStep!()).toBe("Studio process 123 started after 1200ms");
	});

	it("should take the PID before the helper exits", ({ expect }) => {
		expect.assertions(1);

		const { helper, killProcess, studio } = makeLaunch();
		helper.stdout.emit("data", "12");
		helper.stdout.emit("data", "3\r\n");
		void studio.kill();

		expect(killProcess).toHaveBeenCalledExactlyOnceWith(123);
	});

	it("should take the PID only once", ({ expect }) => {
		expect.assertions(1);

		const { helper, killProcess, studio } = makeLaunch();
		void studio.kill();
		helper.stdout.emit("data", "5\n");
		void studio.kill();
		helper.finish({ code: 0, stdout: "6\n" });

		expect(killProcess).toHaveBeenCalledExactlyOnceWith(5);
	});

	it("should read the helper output as UTF-8", ({ expect }) => {
		expect.assertions(2);

		const { helper } = makeLaunch();

		expect(helper.stdout.encoding).toBe("utf8");
		expect(helper.stderr.encoding).toBe("utf8");
	});

	it("should ignore a helper failure after the PID arrives", ({ expect }) => {
		expect.assertions(1);

		const { errors, helper } = makeLaunch();
		helper.stdout.emit("data", "5\n");
		helper.emit("error", new Error("late"));
		helper.finish({ code: 1, stderr: "WaitForInputIdle failed" });

		expect(errors).toStrictEqual([]);
	});

	it("should report Studio's exit when the helper closes after the PID", ({ expect }) => {
		expect.assertions(1);

		const { helper, onExit } = makeLaunch();
		helper.stdout.emit("data", "5\n");
		helper.finish({ code: 0 });

		expect(onExit).toHaveBeenCalledOnce();
	});

	it("should report Studio's exit apart from the helper's", ({ expect }) => {
		expect.assertions(4);

		const { helper, onExit, onStudioExit } = makeLaunch();
		helper.stdout.emit("data", `5\r\n${STUDIO_EXITED_MARKER}\r\n`);

		expect(onStudioExit).toHaveBeenCalledOnce();
		expect(onExit).not.toHaveBeenCalled();

		helper.finish({ code: 0 });

		expect(onStudioExit).toHaveBeenCalledOnce();
		expect(onExit).toHaveBeenCalledOnce();
	});

	it("should not offer Studio's exit apart from a helper that cannot report it", ({ expect }) => {
		expect.assertions(1);

		const { studio } = makeLaunch({ reportsStudioExit: false });

		expect(studio.onStudioExit).toBeUndefined();
	});

	it("should report Studio's exit when the helper closes without the marker", ({ expect }) => {
		expect.assertions(1);

		const { helper, onStudioExit } = makeLaunch();
		helper.stdout.emit("data", "5\n");
		helper.finish({ code: 0 });

		expect(onStudioExit).toHaveBeenCalledOnce();
	});

	it("should stop the helper at once on a kill after Studio exited", async ({ expect }) => {
		expect.assertions(2);

		const { helper, killProcess, studio } = makeLaunch();
		helper.stdout.emit("data", `5\n${STUDIO_EXITED_MARKER}\n`);
		const cleanup = studio.kill();

		expect(helper.kill).toHaveBeenCalledOnce();

		helper.emit("close", 1);
		await cleanup;

		expect(killProcess).not.toHaveBeenCalled();
	});

	it("should stop the helper once Studio exits after a kill", ({ expect }) => {
		expect.assertions(1);

		const { helper, studio } = makeLaunch();
		helper.stdout.emit("data", "5\n");
		void studio.kill();
		helper.stdout.emit("data", `${STUDIO_EXITED_MARKER}\n`);

		expect(helper.kill).toHaveBeenCalledOnce();
	});

	it("should report only a launch failure when the helper closes before the PID", ({
		expect,
	}) => {
		expect.assertions(2);

		const { errors, helper, onExit } = makeLaunch();
		helper.finish({ code: 1, stderr: "boom" });

		expect(errors).toHaveLength(1);
		expect(onExit).not.toHaveBeenCalled();
	});

	it("should clear the stale place lock before spawning the helper", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = makeLaunch();

		expect(fileSystem.existsSync(`${PLACE_FILE}.lock`)).toBeFalse();
	});

	it("should finish cleanup after stopping Studio when the PID arrives late", async ({
		expect,
	}) => {
		expect.assertions(4);

		const { helper, killProcess, studio } = makeLaunch();
		const complete = vi.fn<() => void>();
		const cleanup = Promise.resolve(studio.kill()).then(complete);
		await Promise.resolve();

		expect(killProcess).not.toHaveBeenCalled();
		expect(complete).not.toHaveBeenCalled();

		helper.finish({ code: 0, stdout: "77" });
		await cleanup;

		expect(killProcess).toHaveBeenCalledExactlyOnceWith(77);
		expect(complete).toHaveBeenCalledAfter(killProcess);
	});

	it("should finish cleanup at the cap when the helper never reports a PID", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		useFakeTimers(onTestFinished);

		const { helper, studio, writeLine } = makeLaunch();
		const cleanup = studio.kill();
		const repeated = studio.kill();

		expect(helper.kill).not.toHaveBeenCalled();

		vi.advanceTimersByTime(5000);
		await Promise.all([cleanup, repeated]);

		expect(helper.kill).toHaveBeenCalledOnce();
		expect(writeLine).toHaveBeenCalledExactlyOnceWith(
			"studio-cli: test helper helper did not end within 5 seconds of the kill and was stopped.",
		);
	});

	it("should write the line about a stopped helper to stderr by default", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const { studio } = makeLaunch({ hasLineWriter: false });
		void studio.kill();
		vi.advanceTimersByTime(5000);

		expect(stderr).toHaveBeenCalledExactlyOnceWith(
			"studio-cli: test helper helper did not end within 5 seconds of the kill and was stopped.\n",
		);
	});

	it("should stop a helper that outlives a kill by the exit cap", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const { helper, studio } = makeLaunch();
		helper.stdout.emit("data", "5\r\n");
		void studio.kill();
		vi.advanceTimersByTime(4999);

		expect(helper.kill).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);

		expect(helper.kill).toHaveBeenCalledOnce();
	});

	it("should end a kill after Studio exited by the exit cap when the helper never closes", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { helper, studio } = makeLaunch();
		helper.stdout.emit("data", `5\n${STUDIO_EXITED_MARKER}\n`);
		const cleanup = studio.kill();
		vi.advanceTimersByTime(5000);

		await expect(cleanup).resolves.toBeUndefined();
	});

	it("should leave a helper that exited within the exit cap", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const { helper, studio, writeLine } = makeLaunch();
		helper.stdout.emit("data", "5\r\n");
		void studio.kill();
		helper.exitCode = 0;
		vi.advanceTimersByTime(5000);

		expect(helper.kill).not.toHaveBeenCalled();
		expect(writeLine).not.toHaveBeenCalled();
	});

	it("should leave a signalled helper at the exit cap", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { helper, studio } = makeLaunch();
		helper.stdout.emit("data", "5\r\n");
		void studio.kill();
		helper.signalCode = "SIGTERM";
		vi.advanceTimersByTime(5000);

		expect(helper.kill).not.toHaveBeenCalled();
	});

	it("should kill once the place lock is released", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const { fileSystem, helper, killProcess, studio, volume } = makeLaunch();
		helper.finish({ code: 0, stdout: "5" });
		fileSystem.writeFileSync(`${PLACE_FILE}.lock`, "");
		studio.killOnLockRelease(10_000);
		vi.advanceTimersByTime(200);

		expect(killProcess).not.toHaveBeenCalled();

		volume.rmSync(`${PLACE_FILE}.lock`);
		vi.advanceTimersByTime(100);

		expect(killProcess).toHaveBeenCalledExactlyOnceWith(5);
	});

	it("should report a helper that exits non-zero under its label", ({ expect }) => {
		expect.assertions(1);

		const { errors, helper } = makeLaunch();
		helper.finish({ code: 1, stderr: "CreateDesktopW failed\r\n" });

		expect(errors.map((error) => error.message)).toStrictEqual([
			"studio-cli: test helper launch failed (exit 1): CreateDesktopW failed",
		]);
	});

	it("should report a helper that prints no PID", ({ expect }) => {
		expect.assertions(1);

		const { errors, helper } = makeLaunch();
		helper.finish({ code: 0, stdout: "garbage\r\n" });

		expect(errors.map((error) => error.message)).toStrictEqual([
			"studio-cli: test helper helper printed no PID: garbage",
		]);
	});

	it("should report a helper that fails to spawn", ({ expect }) => {
		expect.assertions(1);

		const { errors, helper } = makeLaunch();
		const failure = new Error("spawn powershell.exe ENOENT");
		helper.emit("error", failure);

		expect(errors).toStrictEqual([failure]);
	});
});
