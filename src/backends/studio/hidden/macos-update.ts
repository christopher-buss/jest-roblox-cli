import { EventEmitter } from "node:events";
import process from "node:process";

import type { FileSystem } from "../../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";
import type { StudioCliProcess } from "../cli/cli-types.ts";
import type { ProcessRow } from "../cli/process/process-tree.ts";
import { namesExecutable, readProcesses, sendKill } from "../cli/process/process-tree.ts";
import { placeLockFile, watchLockRelease } from "../lock.ts";

const FOLLOW_POLL_MS = 1000;
const STOP_POLL_MS = 500;
const QUIET_STOP_PASSES = 4;
const MAX_STOP_PASSES = 10;
const INSTALLER_EXECUTABLE = "/RobloxStudioInstaller.app/Contents/MacOS/RobloxStudioInstaller ";

interface UpdateFollow {
	args: Array<string>;
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	hideStudio: (pid: number) => void;
	killStudio: (pid: number) => void;
	placeFile: string;
	runScriptFile: string;
	studioPath: string;
}

interface RunProcesses {
	installers: Array<ProcessRow>;
	studios: Array<ProcessRow>;
}

interface UpdateProgress {
	hasEnded: (running: RunProcesses) => boolean;
	hasInstaller: () => boolean;
	step: () => string | undefined;
}

interface UpdateWatch {
	start: () => void;
	step: () => string | undefined;
	stopAsync: () => Promise<void>;
}

export function followStudioUpdate(
	first: StudioCliProcess,
	options: UpdateFollow,
): StudioCliProcess {
	const events = new EventEmitter<{ exit: []; studioExit: [] }>();
	const watch = watchUpdate(options, () => {
		events.emit("exit");
	});
	first.onExit(() => {
		watch.start();
		events.emit("studioExit");
	});

	return {
		...stopControls(first, { options, watch }),
		launchStep: first.launchStep,
		onError: first.onError,
		onExit: (listener) => {
			events.on("exit", listener);
		},
		onStudioExit: (listener) => {
			events.on("studioExit", listener);
		},
		updateStep: watch.step,
	};
}

function stopControls(
	first: StudioCliProcess,
	{ options, watch }: { options: UpdateFollow; watch: UpdateWatch },
): Pick<StudioCliProcess, "kill" | "killOnLockRelease"> {
	let stopping: Promise<void> | undefined;
	async function stopAsync(): Promise<void> {
		await first.kill();
		await watch.stopAsync();
	}

	async function terminateAsync(): Promise<void> {
		stopping ??= stopAsync();
		return stopping;
	}

	return {
		kill: terminateAsync,
		killOnLockRelease: (graceCapMs) => {
			watchLockRelease({
				fileSystem: options.fileSystem,
				graceCapMs,
				lockFile: placeLockFile(options.placeFile),
				terminate: () => {
					void terminateAsync();
				},
			});
		},
	};
}

function trackUpdate({ args, hideStudio, studioPath }: UpdateFollow): UpdateProgress {
	const exitedAtMs = Date.now();
	const firstCommand = [studioPath, ...args].join(" ");
	let hasInstaller = false;
	let step: string | undefined;
	return {
		hasEnded: ({ installers, studios }) => {
			hasInstaller ||= installers.length > 0;
			const studio = studios.find(({ command }) => command !== firstCommand);
			if (studio === undefined) {
				return step !== undefined;
			}

			if (step === undefined) {
				const elapsedMs = Date.now() - exitedAtMs;
				step = `updated Studio process ${studio.pid.toString()} started after ${elapsedMs.toString()}ms`;
				hideStudio(studio.pid);
			}

			return false;
		},
		hasInstaller: () => hasInstaller,
		step: () => step,
	};
}

function findRunProcesses({
	childProcess,
	runScriptFile,
	studioPath,
}: UpdateFollow): RunProcesses | undefined {
	const own = readProcesses(childProcess)?.filter(({ command }) => {
		return command.includes(runScriptFile);
	});
	return own === undefined
		? undefined
		: {
				installers: own.filter(({ command }) => command.includes(INSTALLER_EXECUTABLE)),
				studios: own.filter(({ command }) => namesExecutable(command, studioPath)),
			};
}

function stopFoundProcesses(follow: UpdateFollow): boolean {
	const running = findRunProcesses(follow);
	if (running === undefined) {
		return true;
	}

	for (const { pid } of running.installers) {
		if (sendKill(follow.childProcess, pid)) {
			process.stderr.write(
				`studio-cli: Stopped the Studio installer, PID ${pid.toString()}.\n`,
			);
		}
	}

	for (const { pid } of running.studios) {
		follow.killStudio(pid);
	}

	return [...running.installers, ...running.studios].length > 0;
}

async function stopUpdateAsync(follow: UpdateFollow, hasInstaller: boolean): Promise<void> {
	let quietPassesLeft = hasInstaller ? QUIET_STOP_PASSES : 0;
	for (let pass = 0; pass < MAX_STOP_PASSES; pass += 1) {
		if (stopFoundProcesses(follow)) {
			quietPassesLeft = QUIET_STOP_PASSES;
		}

		if (quietPassesLeft === 0) {
			return;
		}

		quietPassesLeft -= 1;
		await new Promise((resolve) => {
			setTimeout(resolve, STOP_POLL_MS);
		});
	}
}

function watchUpdate(follow: UpdateFollow, onExit: () => void): UpdateWatch {
	let isStopped = false;
	let progress: undefined | UpdateProgress;
	let timer: NodeJS.Timeout | undefined;
	function poll(current: UpdateProgress): void {
		const running = findRunProcesses(follow);
		if (running !== undefined && current.hasEnded(running)) {
			onExit();
			return;
		}

		timer = setTimeout(poll, FOLLOW_POLL_MS, current);
	}

	return {
		start: () => {
			if (isStopped) {
				return;
			}

			progress = trackUpdate(follow);
			poll(progress);
		},
		step: () => progress?.step(),
		stopAsync: async () => {
			isStopped = true;
			clearTimeout(timer);
			await stopUpdateAsync(follow, progress?.hasInstaller() === true);
		},
	};
}
