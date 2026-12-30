import * as path from "node:path";

import type { FileSystem } from "#src/file-system/file-system.ts";

const DEFAULT_AGE_SECONDS = 60;

export function ageFile(fileSystem: FileSystem, filePath: string, ageSeconds: number): void {
	const aged = new Date(Date.now() - ageSeconds * 1000);
	fileSystem.utimesSync(filePath, aged, aged);
}

export function writeAgedFile(fileSystem: FileSystem, filePath: string, contents: string): void {
	fileSystem.mkdirSync(path.dirname(filePath), { recursive: true });
	fileSystem.writeFileSync(filePath, contents);
	ageFile(fileSystem, filePath, DEFAULT_AGE_SECONDS);
}
