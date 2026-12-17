import type { FileSystem } from "../../../utils/file-system.ts";
import {
	findStudioLog,
	readLoggedInBootStep,
	type StudioLog,
	type StudioLogSearch,
} from "./studio-log.ts";

export const BOOT_TIMEOUT_ENV = "JEST_ROBLOX_STUDIO_BOOT_TIMEOUT";

export const DEFAULT_BOOT_WATCH_MS = 45_000;

const BOOT_CAP_FACTOR = 3;

const BOOT_POLL_MS = 1000;

const NOT_LOGGED_IN_CAUSE = "  Probable cause: Studio is not logged in.";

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
	search: StudioLogSearch;
}

type BootFailure = "cap" | "no-log" | "stall";

interface BootUpdate {
	version: string | undefined;
}

interface BootWatch {
	clear: () => void;
	readLogs: () => Set<string>;
}

interface OwnLogTracker {
	grownAt: (nowMs: number) => false | number;
	readLogs: () => Set<string>;
}

interface BootWatchOptions extends BootOptions {
	update: BootUpdate | undefined;
}

export function updateTarget(version: string | undefined): string {
	return version === undefined ? "an update" : `version ${version}`;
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
				search: { ...options.search, launchedAtMs: Date.now(), read },
				update: { version },
			});
		},
	};
}

function bootCapMs(bootTimeout: number): number {
	return BOOT_CAP_FACTOR * bootTimeout;
}

function bootCause(ownLog: StudioLog | undefined): string {
	if (ownLog === undefined) {
		return `${NOT_LOGGED_IN_CAUSE} Open Roblox Studio, log in, then run again.`;
	}

	const step = readLoggedInBootStep(ownLog);
	return step === undefined
		? `${NOT_LOGGED_IN_CAUSE} Its own log shows no login. Open Roblox Studio, log in, then run again.`
		: `  Studio logged in, but did not start the run in time: a slow boot, or Studio stuck after login. Last boot step: ${step}`;
}

function bootFailureHeadline({
	bootTimeout,
	failure,
	search,
	update,
}: {
	bootTimeout: number;
	failure: BootFailure;
	search: StudioLogSearch;
	update: BootUpdate | undefined;
}): Exclude<Headline, string> {
	const studio =
		update === undefined
			? "studio-cli: Studio"
			: `studio-cli: Studio exited to install ${updateTarget(update.version)}, and the updated Studio`;
	const failed = {
		"cap": `did not start the run within ${bootCapMs(bootTimeout).toString()}ms, the boot cap of ${BOOT_CAP_FACTOR.toString()} times the boot timeout, while its own log still grew.`,
		"no-log": `did not start the run within ${bootTimeout.toString()}ms.`,
		"stall": `did not start the run, and its own log did not grow for ${bootTimeout.toString()}ms.`,
	}[failure];
	return {
		describe: (ownLog) => {
			return [
				`${studio} ${failed}`,
				bootCause(ownLog),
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
		readLogs: () => read,
	};
}

function watchBoot(options: BootWatchOptions): BootWatch {
	const { arm, bootTimeout, search, update } = options;
	function armFailure(ms: number, failure: BootFailure): NodeJS.Timeout {
		return arm(ms, bootFailureHeadline({ bootTimeout, failure, search, update }));
	}

	const ownLog = trackOwnLog(options);
	let stallTimer = armFailure(bootTimeout, "no-log");
	const capTimer = armFailure(bootCapMs(bootTimeout), "cap");
	let pollTimer = setTimeout(poll, BOOT_POLL_MS).unref();

	function poll(): void {
		const nowMs = Date.now();
		const grownAtMs = ownLog.grownAt(nowMs);
		if (grownAtMs !== false) {
			clearTimeout(stallTimer);
			stallTimer = armFailure(Math.max(0, grownAtMs + bootTimeout - nowMs), "stall");
		}

		pollTimer = setTimeout(poll, BOOT_POLL_MS).unref();
	}

	return {
		clear: () => {
			clearTimeout(stallTimer);
			clearTimeout(capTimer);
			clearTimeout(pollTimer);
		},
		readLogs: ownLog.readLogs,
	};
}
