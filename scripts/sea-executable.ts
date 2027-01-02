import path from "node:path";

import type { FileSystem } from "../src/file-system/file-system.ts";

export interface SeaExecutableOptions {
	readonly cacheDirectory: string;
	readonly execPath: string;
	readonly fileSystem: FileSystem;
	readonly platform: NodeJS.Platform;
	readonly strip: (file: string) => void;
	readonly version: string;
}

export function resolveSeaExecutable({
	cacheDirectory,
	execPath,
	fileSystem,
	platform,
	strip,
	version,
}: SeaExecutableOptions): string {
	if (platform !== "linux") {
		return execPath;
	}

	const executable = path.posix.join(cacheDirectory, `node-${version}-${platform}-stripped`);
	if (fileSystem.existsSync(executable)) {
		return executable;
	}

	const pending = `${executable}.pending`;
	fileSystem.mkdirSync(cacheDirectory, { recursive: true });
	fileSystem.copyFileSync(execPath, pending);
	// The caller injects the blob after this; stripping an executable that
	// already holds one breaks it.
	strip(pending);
	fileSystem.renameSync(pending, executable);
	return executable;
}
