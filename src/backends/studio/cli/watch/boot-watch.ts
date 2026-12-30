import type { FileSystem } from "../../../../file-system/file-system.ts";
import { BOOT_TIMEOUT_ENV } from "../../boot-timeout.ts";
import {
	findStudioLog,
	readLoggedInBootStep,
	type StudioLog,
	type StudioLogSearch,
} from "./studio-log.ts";

const BOOT_CAP_FACTOR = 3;

const BOOT_POLL_MS = 1000;

const NO_LOG_CAUSE =
	"  Found no log of this Studio, so the cause is not known. Open Roblox Studio to see that it starts and is logged in.";

export type Headline =
	| string
	| {
			describe: (ownLog: StudioLog | undefined) => string;
			studioLog: StudioLogSearch;
	  };

export type ArmExpiry = (ms: number, headline: Headline) => NodeJS.Timeout;

export interface Boot {
	clear: () => void;
	restart: (version: string | undefined) => void;
}

interface BootOptions {
	arm: ArmExpiry;
	bootTimeout: number;
	fileSystem: FileSystem;
	launchStep?: (() => string | undefined) | undefined;
	search: StudioLogSearch;
	updateStep?: (() => string | undefined) | undefined;
}

type BootFailure = "cap" | "no-log" | "no-log-after-step" | "stall";

interface BootUpdate {
	version: string | undefined;
}

interface BootWatch {
	clear: () => void;
	readLogs: () => Set<string>;
}

interface OwnLogTracker {
	grownAt: (nowMs: number) => false | number;
	isFound: () => boolean;
	readLogs: () => Set<string>;
}

interface BootWindow {
	failure: BootFailure;
	ms: number;
}

interface ProgressTracker {
	nextWindow: (nowMs: number) => BootWindow | undefined;
	readLogs: () => Set<string>;
}

interface BootWatchOptions extends BootOptions {
	update: BootUpdate | undefined;
}

interface BootFailureContext extends Pick<
	BootWatchOptions,
	"bootTimeout" | "launchStep" | "search" | "update"
> {
	failure: BootFailure;
}

export function updateTarget(version: string | undefined): string {
	return version === undefined ? "an update" : `version ${version}`;
}

export function bootCapMs(bootTimeout: number): number {
	return BOOT_CAP_FACTOR * bootTimeout;
}

export function signInGateWaitMs({
	bootTimeout,
	gracefulShutdownTimeout,
}: {
	bootTimeout: number;
	gracefulShutdownTimeout: number;
}): number {
	return 2 * bootCapMs(bootTimeout) + gracefulShutdownTimeout;
}

export function startBoot(options: BootOptions): Boot {
	let watch = watchBoot({ ...options, update: undefined });
	let canRestart = true;
	return {
		clear: () => {
			canRestart = false;
			watch.clear();
		},
		restart: (version) => {
			if (!canRestart) {
				return;
			}

			canRestart = false;
			const read = watch.readLogs();
			watch.clear();
			watch = watchBoot({
				...options,
				launchStep: options.updateStep,
				search: { ...options.search, launchedAtMs: Date.now(), read },
				update: { version },
			});
		},
	};
}

function isInstalling({ launchStep }: Pick<BootOptions, "launchStep">): boolean {
	return launchStep !== undefined && launchStep() === undefined;
}

function bootCause(ownLog: StudioLog | undefined, launchStep: BootOptions["launchStep"]): string {
	if (ownLog === undefined) {
		const step = launchStep?.();
		return step === undefined ? NO_LOG_CAUSE : `${NO_LOG_CAUSE}\n  Last launch step: ${step}.`;
	}

	const step = readLoggedInBootStep(ownLog);
	return step === undefined
		? "  Probable cause: Studio is not logged in. Its own log shows no login. Open Roblox Studio, log in, then run again."
		: `  Studio logged in, but did not start the run in time: a slow boot, or Studio stuck after login. Last boot step: ${step}`;
}

function describeBootFailure(
	ownLog: StudioLog | undefined,
	{ bootTimeout, failure, launchStep, search, update }: BootFailureContext,
): Array<string> {
	const exited = `studio-cli: Studio exited to install ${updateTarget(update?.version)}`;
	if (isInstalling({ launchStep })) {
		return [
			`${exited}, but the installer did not start the updated Studio within ${bootCapMs(bootTimeout).toString()}ms.`,
			`  See the newest RobloxStudioInstaller log in ${String(search.directory)}.`,
		];
	}

	const studio =
		update === undefined ? "studio-cli: Studio" : `${exited}, and the updated Studio`;
	const failed = {
		"cap": `did not start the run within ${bootCapMs(bootTimeout).toString()}ms, the boot cap of ${BOOT_CAP_FACTOR.toString()} times the boot timeout, while its own log still grew.`,
		"no-log": `did not start the run within ${bootTimeout.toString()}ms.`,
		"no-log-after-step": `did not start the run within ${bootTimeout.toString()}ms of its last launch step.`,
		"stall": `did not start the run, and its own log did not grow for ${bootTimeout.toString()}ms.`,
	}[failure];
	return [`${studio} ${failed}`, bootCause(ownLog, launchStep)];
}

function bootFailureHeadline(context: BootFailureContext): Exclude<Headline, string> {
	const { search } = context;
	return {
		describe: (ownLog) => {
			return [
				...describeBootFailure(ownLog, context),
				`  On a slow machine, set ${BOOT_TIMEOUT_ENV} to allow a slower boot.`,
			].join("\n");
		},
		studioLog: { ...search, read: new Set(search.read) },
	};
}

function trackOwnLog({
	fileSystem,
	search,
}: Pick<BootWatchOptions, "fileSystem" | "search">): OwnLogTracker {
	const read = new Set(search.read);
	let logPath: string | undefined;
	let logSize = 0;
	function readGrowth(nowMs: number): false | number {
		const isFirstFind = logPath === undefined;
		logPath ??= findStudioLog(fileSystem, { ...search, read })?.path;
		if (logPath === undefined) {
			return false;
		}

		const { mtimeMs, size } = fileSystem.statSync(logPath);
		if (!isFirstFind && size <= logSize) {
			return false;
		}

		logSize = size;
		return isFirstFind ? Math.min(mtimeMs, nowMs) : nowMs;
	}

	return {
		grownAt: (nowMs) => {
			try {
				return readGrowth(nowMs);
			} catch {
				return false;
			}
		},
		isFound: () => logPath !== undefined,
		readLogs: () => read,
	};
}

function trackProgress(options: BootWatchOptions): ProgressTracker {
	const { bootTimeout, launchStep } = options;
	const ownLog = trackOwnLog(options);
	let lastStep = launchStep?.();
	return {
		nextWindow: (nowMs): BootWindow | undefined => {
			const grownAtMs = ownLog.grownAt(nowMs);
			if (grownAtMs !== false) {
				return { failure: "stall", ms: Math.max(0, grownAtMs + bootTimeout - nowMs) };
			}

			const step = launchStep?.();
			if (step === lastStep || ownLog.isFound()) {
				return undefined;
			}

			lastStep = step;
			return { failure: "no-log-after-step", ms: bootTimeout };
		},
		readLogs: ownLog.readLogs,
	};
}

function watchBoot(options: BootWatchOptions): BootWatch {
	const { arm, bootTimeout } = options;
	function armFailure(ms: number, failure: BootFailure): NodeJS.Timeout {
		return arm(ms, bootFailureHeadline({ ...options, failure }));
	}

	const progress = trackProgress(options);
	let windowTimer = isInstalling(options) ? undefined : armFailure(bootTimeout, "no-log");
	const capTimer = armFailure(bootCapMs(bootTimeout), "cap");
	let pollTimer = setTimeout(poll, BOOT_POLL_MS).unref();

	function poll(): void {
		const next = progress.nextWindow(Date.now());
		if (next !== undefined) {
			clearTimeout(windowTimer);
			windowTimer = armFailure(next.ms, next.failure);
		}

		pollTimer = setTimeout(poll, BOOT_POLL_MS).unref();
	}

	return {
		clear: () => {
			clearTimeout(windowTimer);
			clearTimeout(capTimer);
			clearTimeout(pollTimer);
		},
		readLogs: progress.readLogs,
	};
}
