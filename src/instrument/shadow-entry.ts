import type { FileSystem } from "../file-system/file-system.ts";

export function createShadowDirectory(shadowPath: string, fileSystem: FileSystem): boolean {
	// One level only: callers must walk parent-first.
	const existing = fileSystem.statSync(shadowPath, { throwIfNoEntry: false });
	if (existing?.isDirectory() === true) {
		return false;
	}

	// Cleared here: `mkdirSync` onto a file throws in Node, not in memfs.
	if (existing !== undefined) {
		fileSystem.rmSync(shadowPath, { force: true });
	}

	fileSystem.mkdirSync(shadowPath, { recursive: true });
	return true;
}

export function clearDirectoryAtFilePath(shadowPath: string, fileSystem: FileSystem): void {
	if (fileSystem.statSync(shadowPath, { throwIfNoEntry: false })?.isDirectory() === true) {
		fileSystem.rmSync(shadowPath, { force: true, recursive: true });
	}
}

export function shadowHoldsFile(shadowPath: string, fileSystem: FileSystem): boolean {
	return fileSystem.statSync(shadowPath, { throwIfNoEntry: false })?.isFile() === true;
}
