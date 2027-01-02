import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import process from "node:process";

import type { FileSystem } from "../../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";
import type { StudioCliProcess } from "../cli/cli-types.ts";
import { clearStaleLock, watchLockRelease } from "../lock.ts";

const LINE_SPLIT_PATTERN = /\r?\n/u;
const PID_PATTERN = /^\d+$/u;
const HELPER_EXIT_CAP_MS = 5000;

export const STUDIO_EXITED_MARKER = "studio-exited";

export interface HiddenLaunchRequest {
	args: Array<string>;
	childProcess: ChildProcessRunner;
	environment: NodeJS.ProcessEnv;
	fileSystem: FileSystem;
	placeFile: string;
	studioPath: string;
	writeLine?: ((line: string) => void) | undefined;
}

export interface HiddenHelperLaunch {
	fileSystem: FileSystem;
	killStudio: (pid: number) => void;
	label: string;
	placeFile: string;
	reportsStudioExit: boolean;
	spawnHelper: () => ChildProcess;
	writeLine?: HiddenLaunchRequest["writeLine"];
}

interface HelperEvents {
	exit: [];
	failure: [Error];
	studioExit: [];
}

interface KillActions {
	readonly killStudio: (pid: number) => void;
	readonly onHelperStopped: () => void;
}

interface KillState {
	hasStudioExited: boolean;
	isKillRequested: boolean;
	studioPid: number | undefined;
}

interface HelperOutput {
	readonly events: EventEmitter<HelperEvents>;
	hasPid: boolean;
	readonly kill: Pick<KillState, "hasStudioExited">;
	readonly onPid: (pid: number) => void;
	stderr: string;
	stdout: string;
}

export function launchThroughHelper(launch: HiddenHelperLaunch): StudioCliProcess {
	const { fileSystem, label, writeLine = writeStderrLine } = launch;
	const lockFile = clearStaleLock(fileSystem, launch.placeFile);
	const events = new EventEmitter<HelperEvents>();
	const helper = launch.spawnHelper();
	const { onPid, state, terminateAsync } = deferredKill(helper, {
		events,
		killStudio: launch.killStudio,
		onHelperStopped: () => {
			writeLine(
				`studio-cli: ${label} helper did not end within ${HELPER_EXIT_CAP_MS / 1000} seconds of the kill and was stopped.`,
			);
		},
	});
	const started = trackStudioStart(label, onPid);
	watchHelper(helper, { events, kill: state, label, onPid: started.onPid });

	return {
		kill: terminateAsync,
		killOnLockRelease: lockReleaseKill({ fileSystem, lockFile, terminateAsync }),
		launchStep: started.launchStep,
		onError: (listener) => {
			events.on("failure", listener);
		},
		onExit: (listener) => {
			events.on("exit", listener);
		},
		...(launch.reportsStudioExit ? { onStudioExit: firstExitListener(events) } : {}),
	};
}

function trackStudioStart(
	label: string,
	onPid: (pid: number) => void,
): {
	launchStep: () => string;
	onPid: (pid: number) => void;
} {
	const launchedAtMs = Date.now();
	let step = `the ${label} helper has not started Studio`;
	return {
		launchStep: () => step,
		onPid: (pid) => {
			const elapsedMs = Date.now() - launchedAtMs;
			step = `Studio process ${pid.toString()} started after ${elapsedMs.toString()}ms`;
			onPid(pid);
		},
	};
}

function writeStderrLine(line: string): void {
	process.stderr.write(`${line}\n`);
}

function lockReleaseKill({
	fileSystem,
	lockFile,
	terminateAsync,
}: {
	fileSystem: FileSystem;
	lockFile: string;
	terminateAsync: () => Promise<void>;
}): StudioCliProcess["killOnLockRelease"] {
	return (graceCapMs) => {
		watchLockRelease({
			fileSystem,
			graceCapMs,
			lockFile,
			terminate: () => {
				void terminateAsync();
			},
		});
	};
}

function firstExitListener(
	events: EventEmitter<HelperEvents>,
): NonNullable<StudioCliProcess["onStudioExit"]> {
	return (listener) => {
		let hasFired = false;
		function fire(): void {
			if (hasFired) {
				return;
			}

			hasFired = true;
			listener();
		}

		events.on("studioExit", fire);
		events.on("exit", fire);
	};
}

function stopHelper(helper: ChildProcess): boolean {
	const isRunning = helper.exitCode === null && helper.signalCode === null;
	if (isRunning) {
		helper.kill();
	}

	return isRunning;
}

function startKill(
	helper: ChildProcess,
	{
		killStudio,
		onHelperStopped,
		state,
		stopped,
	}: KillActions & { state: KillState; stopped: () => void },
): void {
	setTimeout(() => {
		if (stopHelper(helper)) {
			onHelperStopped();
		}

		stopped();
	}, HELPER_EXIT_CAP_MS).unref();
	if (state.hasStudioExited) {
		stopHelper(helper);
	} else if (state.studioPid !== undefined) {
		killStudio(state.studioPid);
	}
}

function deferredKill(
	helper: ChildProcess,
	{ events, ...actions }: KillActions & { events: EventEmitter<HelperEvents> },
): {
	onPid: (pid: number) => void;
	state: KillState;
	terminateAsync: () => Promise<void>;
} {
	const state: KillState = {
		hasStudioExited: false,
		isKillRequested: false,
		studioPid: undefined,
	};
	const stopped = Promise.withResolvers<void>();
	helper.once("close", stopped.resolve);
	events.once("studioExit", () => {
		if (state.isKillRequested) {
			stopHelper(helper);
		}
	});

	return {
		onPid: (pid) => {
			state.studioPid = pid;
			if (state.isKillRequested) {
				actions.killStudio(pid);
			}
		},
		state,
		terminateAsync: async () => {
			if (!state.isKillRequested) {
				state.isKillRequested = true;
				startKill(helper, { ...actions, state, stopped: stopped.resolve });
			}

			return stopped.promise;
		},
	};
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

function takeStudioExit(output: HelperOutput, lines: ReadonlyArray<string>): void {
	if (output.kill.hasStudioExited || lines.every((line) => line !== STUDIO_EXITED_MARKER)) {
		return;
	}

	output.kill.hasStudioExited = true;
	output.events.emit("studioExit");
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

function reportClose(
	output: HelperOutput,
	{ code, label }: { code: null | number; label: string },
): void {
	takePid(output, output.stdout.split(LINE_SPLIT_PATTERN));
	if (!output.hasPid) {
		output.events.emit(
			"failure",
			helperFailure({ code, label, stderr: output.stderr, stdout: output.stdout }),
		);
		return;
	}

	output.events.emit("exit");
}

function watchHelper(
	helper: ChildProcess,
	{
		events,
		kill,
		label,
		onPid,
	}: Pick<HelperOutput, "events" | "kill" | "onPid"> & { label: string },
): void {
	const output: HelperOutput = {
		events,
		hasPid: false,
		kill,
		onPid,
		stderr: "",
		stdout: "",
	};
	helper.stdout?.setEncoding("utf8");
	helper.stderr?.setEncoding("utf8");
	helper.stdout?.on("data", (chunk: string) => {
		output.stdout += chunk;
		const lines = output.stdout.split(LINE_SPLIT_PATTERN).slice(0, -1);
		takePid(output, lines);
		takeStudioExit(output, lines);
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
		reportClose(output, { code, label });
	});
}
