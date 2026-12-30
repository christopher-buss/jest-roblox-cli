import type { ChildProcess, ExecException } from "node:child_process";

import type { ChildProcessRunner } from "../process/child-process.ts";

export const DEFAULT_SPAWN_TIMEOUT = 10_000;

export interface SpawnCheckerOptions {
	args: Array<string>;
	childProcess: ChildProcessRunner;
	command: string;
	cwd: string;
	label: string;
	runTimeout: number;
	spawnTimeout: number;
}

export interface CheckerResult {
	exitCode: number;
	output: string;
	stderr: string;
}

interface SettleOptions {
	error: ExecException | null;
	finish: (action: () => void) => void;
	label: string;
	reject: (reason: Error) => void;
	resolve: (value: CheckerResult) => void;
	runTimeout: number;
	stderr: string;
	stdout: string;
}

export async function spawnCheckerAsync(options: SpawnCheckerOptions): Promise<CheckerResult> {
	return new Promise<CheckerResult>((resolve, reject) => {
		executeChecker({ ...options, reject, resolve });
	});
}

function settleCheckerResult({
	error,
	finish,
	label,
	reject,
	resolve,
	runTimeout,
	stderr,
	stdout,
}: SettleOptions): void {
	if (error === null) {
		finish(() => {
			resolve({ exitCode: 0, output: stdout, stderr });
		});
		return;
	}

	if (error.killed === true) {
		const message = `${label} typecheck timed out after ${String(runTimeout)}ms (timeout)`;
		finish(() => {
			reject(new Error(message));
		});
		return;
	}

	const { code } = error;
	if (typeof code === "number") {
		finish(() => {
			resolve({ exitCode: code, output: stdout !== "" ? stdout : stderr, stderr });
		});
		return;
	}

	finish(() => {
		reject(new Error(error.message, { cause: error }));
	});
}

function armLaunchTimer({
	finish,
	kill,
	label,
	reject,
	spawnTimeout,
}: {
	finish: (action: () => void) => void;
	kill: () => void;
	label: string;
	reject: (reason: Error) => void;
	spawnTimeout: number;
}): ReturnType<typeof setTimeout> {
	const message = `${label} spawn timed out after ${String(spawnTimeout)}ms (spawnTimeout)`;
	return setTimeout(() => {
		kill();
		finish(() => {
			reject(new Error(message));
		});
	}, spawnTimeout);
}

function executeChecker({
	args,
	childProcess,
	command,
	cwd,
	label,
	reject,
	resolve,
	runTimeout,
	spawnTimeout,
}: SpawnCheckerOptions & {
	reject: (reason: Error) => void;
	resolve: (value: CheckerResult) => void;
}): void {
	let child: ChildProcess | undefined;
	const launchTimer = armLaunchTimer({
		finish,
		kill: () => {
			child?.kill();
		},
		label,
		reject,
		spawnTimeout,
	});

	function finish(action: () => void): void {
		clearTimeout(launchTimer);

		action();
	}

	const settle = { finish, label, reject, resolve, runTimeout };
	const limits = { maxBuffer: Infinity, timeout: runTimeout };
	child = childProcess.execFile(
		command,
		args,
		{ ...limits, cwd, encoding: "utf-8", windowsHide: true },
		// eslint-disable-next-line better-max-params/better-max-params -- Node fixes the execFile callback signature.
		(error, stdout, stderr) => {
			settleCheckerResult({ ...settle, error, stderr, stdout });
		},
	);

	child.once("spawn", () => {
		clearTimeout(launchTimer);
	});
}
