import { fromAny } from "@total-typescript/shoehorn";

import type * as childProcess from "node:child_process";
import { describe, it, vi } from "vitest";

import type { ChildProcessRunner } from "../process/child-process.ts";
import { spawnCheckerAsync, type SpawnCheckerOptions } from "./spawn-checker.ts";

type Callback = (error: childProcess.ExecException | null, stdout: string, stderr: string) => void;

function stubChecker(respond?: (callback: Callback) => void) {
	const kill = vi.fn<() => void>();
	let spawnListener: (() => void) | undefined;
	const child: childProcess.ChildProcess = fromAny({
		kill,
		once: (_event: string, listener: () => void) => {
			spawnListener = listener;
		},
	});
	const runner: ChildProcessRunner = fromAny({
		execFile: (...execFileArguments: [string, Array<string>, object, Callback]) => {
			respond?.(execFileArguments[3]);
			return child;
		},
	});
	return { emitSpawn: () => spawnListener?.(), kill, runner };
}

function checker(overrides: Partial<SpawnCheckerOptions> = {}): SpawnCheckerOptions {
	return {
		args: [],
		childProcess: stubChecker().runner,
		command: "checker",
		cwd: "/project",
		label: "checker",
		runTimeout: 30_000,
		spawnTimeout: 30_000,
		...overrides,
	};
}

function respondWith(...response: Parameters<Callback>): Partial<SpawnCheckerOptions> {
	const { runner } = stubChecker((callback) => {
		callback(...response);
	});
	return { childProcess: runner };
}

function exitError(code: number | string): childProcess.ExecException {
	return Object.assign(new Error(`exit ${String(code)}`), { cmd: "tsgo", code });
}

describe(spawnCheckerAsync, () => {
	it("should resolve the stdout of a clean run", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			spawnCheckerAsync(checker(respondWith(null, "clean", "noise"))),
		).resolves.toStrictEqual({ exitCode: 0, output: "clean", stderr: "noise" });
	});

	it("should resolve the stdout of a run that exits with diagnostics", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			spawnCheckerAsync(checker(respondWith(exitError(2), "found", "noise"))),
		).resolves.toStrictEqual({ exitCode: 2, output: "found", stderr: "noise" });
	});

	it("should fall back to stderr when a failing run prints no stdout", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			spawnCheckerAsync(checker(respondWith(exitError(1), "", "broken"))),
		).resolves.toStrictEqual({ exitCode: 1, output: "broken", stderr: "broken" });
	});

	it("should reject a run killed at the run deadline", async ({ expect }) => {
		expect.assertions(1);

		const { runner } = stubChecker((callback) => {
			callback(
				Object.assign(new Error("killed"), { cmd: "tsgo", killed: true }),
				"partial",
				"",
			);
		});

		await expect(
			spawnCheckerAsync(checker({ childProcess: runner, label: "tsgo", runTimeout: 50 })),
		).rejects.toThrow("tsgo typecheck timed out after 50ms (timeout)");
	});

	it("should reject a checker that cannot be spawned", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			spawnCheckerAsync(checker(respondWith(exitError("ENOENT"), "", ""))),
		).rejects.toThrow(/ENOENT/);
	});

	it("should kill and reject a checker that never launches", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const { kill, runner } = stubChecker();
		const result = spawnCheckerAsync(
			checker({ childProcess: runner, label: "luau", spawnTimeout: 100 }),
		);
		vi.advanceTimersByTime(100);

		await expect(result).rejects.toThrow("luau spawn timed out after 100ms (spawnTimeout)");
		expect(kill).toHaveBeenCalledOnce();
	});

	it("should disarm the launch timer once the checker spawns", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		let finish: Callback | undefined;
		const { emitSpawn, kill, runner } = stubChecker((callback) => {
			finish = callback;
		});
		const result = spawnCheckerAsync(checker({ childProcess: runner, spawnTimeout: 100 }));
		emitSpawn();
		vi.advanceTimersByTime(1000);
		finish!(null, "ok", "");
		await result;

		expect(kill).not.toHaveBeenCalled();
	});
});
