import type { FileSystem } from "../../file-system/file-system.ts";
import { watchStudioInterrupt } from "./interrupt.ts";

const LOCK_POLL_INTERVAL_MS = 50;

export function placeLockFile(placeFile: string): string {
	return `${placeFile}.lock`;
}

export function clearStaleLock(fileSystem: FileSystem, placeFile: string): string {
	const lockFile = placeLockFile(placeFile);
	fileSystem.rmSync(lockFile, { force: true });
	return lockFile;
}

export function watchLockRelease({
	fileSystem,
	graceCapMs,
	lockFile,
	terminate,
}: {
	readonly fileSystem: FileSystem;
	readonly graceCapMs: number;
	readonly lockFile: string;
	readonly terminate: () => void;
}): void {
	const deadline = Date.now() + graceCapMs;
	const timer = setInterval(() => {
		const isHeld = fileSystem.existsSync(lockFile) && Date.now() < deadline;
		if (isHeld) {
			return;
		}

		finish();
	}, LOCK_POLL_INTERVAL_MS);
	const stopWatchingInterrupt = watchStudioInterrupt(finish);

	function finish(): void {
		stopWatchingInterrupt();
		clearInterval(timer);
		terminate();
	}
}
