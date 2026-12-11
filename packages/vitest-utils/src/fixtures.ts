import type * as nodeFileSystem from "node:fs";
import path from "node:path";

import { createMemoryFileSystem, type MemoryFileSystem } from "./memory-file-system.ts";

/**
 * Copies a checked-in fixture folder into a fresh memory volume. Each file
 * keeps its real absolute path, so code under test can take the same path it
 * would read on disk.
 *
 * @param directory - The absolute path of the fixture folder.
 * @returns The memory file system that holds the copied files.
 */
export type LoadFixtures = (directory: string) => MemoryFileSystem;

type FixtureSource = Pick<typeof nodeFileSystem, "readdirSync" | "readFileSync">;

export function bindFixtureLoader(source: FixtureSource): LoadFixtures {
	return (directory) => {
		const memory = createMemoryFileSystem();
		copyTree({ directory, source, target: memory.volume });
		return memory;
	};
}

function copyTree({
	directory,
	source,
	target,
}: {
	readonly directory: string;
	readonly source: FixtureSource;
	readonly target: MemoryFileSystem["volume"];
}): void {
	target.mkdirSync(directory, { recursive: true });
	const entries = source.readdirSync(directory, { withFileTypes: true });
	for (const entry of entries) {
		const entryPath = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			copyTree({ directory: entryPath, source, target });
		} else if (entry.isFile()) {
			target.writeFileSync(entryPath, source.readFileSync(entryPath));
		} else {
			throw new Error(`Fixture ${entryPath} is not a file or a directory`);
		}
	}
}
