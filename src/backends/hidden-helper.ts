import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

import type { ChildProcessRunner } from "../utils/child-process.ts";
import type { FileSystem } from "../utils/file-system.ts";
import type { StudioCliProcess } from "./studio/cli/cli-types.ts";
import { clearStaleLock, watchLockRelease } from "./studio/lock.ts";

const LINE_SPLIT_PATTERN = /\r?\n/u;
const PID_PATTERN = /^\d+$/u;
const HELPER_EXIT_CAP_MS = 5000;

export interface HiddenLaunchRequest {
	args: Array<string>;
	childProcess: ChildProcessRunner;
	environment: NodeJS.ProcessEnv;
	fileSystem: FileSystem;
	placeFile: string;
	studioPath: string;
}

export interface HiddenHelperLaunch {
	fileSystem: FileSystem;
	killStudio: (pid: number) => void;
	label: string;
	placeFile: string;
	spawnHelper: () => ChildProcess;
}

interface HelperEvents {
	exit: [];
	failure: [Error];
}

interface HelperOutput {
	hasPid: boolean;
	readonly onPid: (pid: number) => void;
	stderr: string;
	stdout: string;
}

export function launchThroughHelper(launch: HiddenHelperLaunch): StudioCliProcess {
	const { fileSystem, label } = launch;
	const lockFile = clearStaleLock(fileSystem, launch.placeFile);
	const events = new EventEmitter<HelperEvents>();
	const helper = launch.spawnHelper();
	const { onPid, terminateAsync } = deferredKill(helper, launch.killStudio);
	watchHelper(helper, { events, label, onPid });

	return {
		kill: terminateAsync,
		killOnLockRelease: (graceCapMs) => {
			watchLockRelease({
				fileSystem,
				graceCapMs,
				lockFile,
				terminate: () => {
					void terminateAsync();
				},
			});
		},
		onError: (listener) => {
			events.on("failure", listener);
		},
		onExit: (listener) => {
			events.on("exit", listener);
		},
	};
}

function isRunning(helper: ChildProcess): boolean {
	return helper.exitCode === null && helper.signalCode === null;
}

function stopHelper(helper: ChildProcess): void {
	if (isRunning(helper)) {
		helper.kill();
	}
}

function deferredKill(
	helper: ChildProcess,
	killStudio: (pid: number) => void,
): {
	onPid: (pid: number) => void;
	terminateAsync: () => Promise<void>;
} {
	let studioPid: number | undefined;
	let isKillRequested = false;
	const stopped = Promise.withResolvers<void>();
	helper.once("close", stopped.resolve);

	async function terminateAsync(): Promise<void> {
		if (isKillRequested) {
			return stopped.promise;
		}

		isKillRequested = true;
		setTimeout(() => {
			stopHelper(helper);
			stopped.resolve();
		}, HELPER_EXIT_CAP_MS).unref();
		if (studioPid !== undefined) {
			killStudio(studioPid);
		}

		return stopped.promise;
	}

	return {
		onPid: (pid) => {
			studioPid = pid;
			if (isKillRequested) {
				killStudio(pid);
			}
		},
		terminateAsync,
	};
}

function helperFailure({
	code,
	label,
	stderr,
	stdout,
}: {
	code: null | number;
	label: string;
	stderr: string;
	stdout: string;
}): Error {
	if (code !== 0) {
		return new Error(
			`studio-cli: ${label} launch failed (exit ${String(code)}): ${stderr.trim()}`,
		);
	}

	return new Error(`studio-cli: ${label} helper printed no PID: ${stdout.trim()}`);
}

function parsePidLine(line: string): number | undefined {
	const trimmed = line.trim();
	if (!PID_PATTERN.test(trimmed)) {
		return undefined;
	}

	const pid = Number.parseInt(trimmed, 10);
	return pid > 0 ? pid : undefined;
}

function takePid(output: HelperOutput, lines: ReadonlyArray<string>): void {
	if (output.hasPid) {
		return;
	}

	const pid = lines.map(parsePidLine).find((candidate) => candidate !== undefined);
	if (pid !== undefined) {
		output.hasPid = true;
		output.onPid(pid);
	}
}

function watchHelper(
	helper: ChildProcess,
	{
		events,
		label,
		onPid,
	}: { events: EventEmitter<HelperEvents>; label: string; onPid: (pid: number) => void },
): void {
	const output: HelperOutput = { hasPid: false, onPid, stderr: "", stdout: "" };
	helper.stdout?.setEncoding("utf8");
	helper.stderr?.setEncoding("utf8");
	helper.stdout?.on("data", (chunk: string) => {
		output.stdout += chunk;
		takePid(output, output.stdout.split(LINE_SPLIT_PATTERN).slice(0, -1));
	});
	helper.stderr?.on("data", (chunk: string) => {
		output.stderr += chunk;
	});
	helper.on("error", (error) => {
		if (!output.hasPid) {
			events.emit("failure", error);
		}
	});
	helper.on("close", (code) => {
		takePid(output, output.stdout.split(LINE_SPLIT_PATTERN));
		if (!output.hasPid) {
			events.emit(
				"failure",
				helperFailure({ code, label, stderr: output.stderr, stdout: output.stdout }),
			);
			return;
		}

		events.emit("exit");
	});
}
