import { createMemoryFileSystem, type MemoryFileSystem } from "@isentinel/dev-vitest-utils";

import path from "node:path";

import type { FileSystem } from "#src/file-system-types.ts";

interface MemoryFixture {
	directory: string;
	fileSystem: FileSystem;
	fs: MemoryFileSystem["fileSystem"];
}

export function makeFileSystem(files: Record<string, string> = {}): MemoryFixture {
	const directory = path.resolve("virtual-rojo");
	const { fileSystem: fs } = createMemoryFileSystem(files, directory);
	fs.mkdirSync(directory, { recursive: true });

	return {
		directory,
		fileSystem: fs,
		fs,
	};
}
