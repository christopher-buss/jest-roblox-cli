import type { FileSystem } from "../../../../file-system/file-system.ts";
import type { StudioCliProcess } from "../cli-types.ts";
import { updateTarget } from "../watch/boot-watch.ts";
import { expiryTimer, type UnansweredLogs } from "../watch/deadlines.ts";
import { findStudioLog, readUpdateExit, type StudioLogSearch } from "../watch/studio-log.ts";

const STUDIO_EXIT_GRACE_MS = 2000;

const STUDIO_EXIT_HEADLINE = "studio-cli: Studio exited before it sent a result.";

const UPDATE_EXIT_HEADLINE =
	"studio-cli: Studio exited to install an update, and no updated Studio sent a result.";

export function startProcessWatch({
	child,
	fileSystem,
	onExpired,
	onUpdateExit,
	warn,
	...logs
}: UnansweredLogs & {
	child: StudioCliProcess;
	fileSystem: FileSystem;
	onExpired: (error: Error) => void;
	onUpdateExit: (version: string | undefined) => void;
	warn: (line: string) => void;
}): {
	clear: () => void;
} {
	const grace = startExitGrace({ ...logs, fileSystem, onExpired });
	function updateExit(): ReturnType<typeof readUpdateExit> {
		return grace.isCleared() ? undefined : findUpdateExit(fileSystem, logs.studioLog);
	}

	child.onError((error) => {
		onExpired(new Error(error.message, { cause: error }));
	});
	if (child.onStudioExit === undefined) {
		child.onExit(() => {
			const update = updateExit();
			grace.fail(
				update === undefined ? STUDIO_EXIT_HEADLINE : unkeptUpdateHeadline(update.version),
			);
		});
	} else {
		waitOutUpdate(child, {
			grace,
			onStudioExit: child.onStudioExit,
			onUpdateExit,
			updateExit,
			warn,
		});
	}

	return { clear: grace.clear };
}

function startExitGrace({
	fileSystem,
	onExpired,
	...logs
}: UnansweredLogs & { fileSystem: FileSystem; onExpired: (error: Error) => void }): {
	clear: () => void;
	fail: (headline: string) => void;
	isCleared: () => boolean;
} {
	const arm = expiryTimer({ ...logs, fileSystem, onExpired });
	let isCleared = false;
	let timer: NodeJS.Timeout | undefined;
	return {
		clear: () => {
			isCleared = true;
			clearTimeout(timer);
		},
		fail: (headline) => {
			if (isCleared || timer !== undefined) {
				return;
			}

			timer = arm(STUDIO_EXIT_GRACE_MS, headline);
		},
		isCleared: () => isCleared,
	};
}

function updateWaitLine(version: string | undefined): string {
	return `studio-cli: Studio exited to install ${updateTarget(version)}; waiting for the updated Studio to run the tests.\n`;
}

function waitOutUpdate(
	child: StudioCliProcess,
	{
		grace,
		onStudioExit,
		onUpdateExit,
		updateExit,
		warn,
	}: {
		grace: ReturnType<typeof startExitGrace>;
		onStudioExit: NonNullable<StudioCliProcess["onStudioExit"]>;
		onUpdateExit: (version: string | undefined) => void;
		updateExit: () => ReturnType<typeof readUpdateExit>;
		warn: (line: string) => void;
	},
): void {
	let isUpdating = false;
	onStudioExit(() => {
		const update = updateExit();
		if (update === undefined) {
			grace.fail(STUDIO_EXIT_HEADLINE);
			return;
		}

		isUpdating = true;
		warn(updateWaitLine(update.version));
		onUpdateExit(update.version);
	});
	child.onExit(() => {
		grace.fail(isUpdating ? UPDATE_EXIT_HEADLINE : STUDIO_EXIT_HEADLINE);
	});
}

function findUpdateExit(
	fileSystem: FileSystem,
	studioLog: StudioLogSearch,
): ReturnType<typeof readUpdateExit> {
	const ownLog = findStudioLog(fileSystem, studioLog);
	return ownLog === undefined ? undefined : readUpdateExit(ownLog);
}

function unkeptUpdateHeadline(version: string | undefined): string {
	return [
		`studio-cli: Studio exited to install ${updateTarget(version)}, and this launch mode cannot keep the installer running.`,
		"  Open Roblox Studio once by hand to let it update, then run again.",
	].join("\n");
}
