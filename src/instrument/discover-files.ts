import type { FileSystem } from "../file-system/file-system.ts";
import { hashString } from "../file-system/hash.ts";
import type { PosixRoot } from "../paths/normalize-windows-path.ts";
import { underRoot } from "../paths/normalize-windows-path.ts";
import { compileGlobs } from "../paths/picomatch-cache.ts";
import { isLuauTestFile } from "../test-files/test-file-kind.ts";
import type { InstrumentUniverse } from "./instrument-universe.ts";

const SNAPSHOT_SUFFIXES = [".snap.luau", ".snap.lua"] as const;

/** The `coverageCopyIgnorePatterns` gate, over root-relative paths. */
export type CopyIgnoreMatcher = (relativePath: string) => boolean;

export interface RootFiles {
	excluded: Set<string>;
	instrumentable: Set<string>;
}

export interface DiscoverRootFilesOptions {
	fileSystem: FileSystem;
	isCopyIgnored?: CopyIgnoreMatcher | undefined;
	universe?: InstrumentUniverse | undefined;
}

export interface WalkFilter {
	accept: (name: string) => boolean;
	onDirectory?: ((relativePath: string) => void) | undefined;
	skip?: CopyIgnoreMatcher | undefined;
}

export function createCopyIgnoreMatcher(patterns: ReadonlyArray<string>): CopyIgnoreMatcher {
	return compileGlobs(patterns);
}

export function hashCopyIgnorePatterns(patterns: ReadonlyArray<string>): string {
	return hashString(JSON.stringify([...patterns].toSorted()));
}

export function isInstrumentableFile(name: string): boolean {
	return (name.endsWith(".luau") || name.endsWith(".lua")) && !isNonInstrumentedFile(name);
}

export function isSkippedDirectory(name: string): boolean {
	return name === "node_modules" || name.startsWith(".");
}

export function walkLuauDirectory({
	directory,
	fileSystem,
	filter,
	results,
}: {
	directory: string;
	fileSystem: FileSystem;
	filter: WalkFilter;
	results: Array<string>;
}): void {
	walkFrom({ directory, fileSystem, filter, relativePrefix: "", results });
}

export function discoverRootFiles(
	luauRoot: PosixRoot,
	{ fileSystem, isCopyIgnored, universe }: DiscoverRootFilesOptions,
): RootFiles {
	const discovered: Array<string> = [];
	walkLuauDirectory({
		directory: luauRoot,
		fileSystem,
		filter: { accept: isInstrumentableFile, skip: isCopyIgnored },
		results: discovered,
	});

	if (universe === undefined) {
		return { excluded: new Set(), instrumentable: new Set(discovered) };
	}

	const excluded = new Set<string>();
	const instrumentable = new Set<string>();
	for (const relativePath of discovered) {
		const isInUniverse = universe.includes(underRoot(luauRoot, relativePath));
		(isInUniverse ? instrumentable : excluded).add(relativePath);
	}

	return { excluded, instrumentable };
}

function isNonInstrumentedFile(filename: string): boolean {
	return (
		isLuauTestFile(filename) || SNAPSHOT_SUFFIXES.some((suffix) => filename.endsWith(suffix))
	);
}

function walkFrom({
	directory,
	relativePrefix,
	...walk
}: {
	directory: string;
	fileSystem: FileSystem;
	filter: WalkFilter;
	relativePrefix: string;
	results: Array<string>;
}): void {
	const { fileSystem, filter, results } = walk;
	const entries = fileSystem.readdirSync(directory, { withFileTypes: true });
	for (const entry of entries) {
		const relative = relativePrefix + entry.name;
		if (filter.skip?.(relative) === true) {
			continue;
		}

		if (entry.isDirectory()) {
			if (isSkippedDirectory(entry.name)) {
				continue;
			}

			filter.onDirectory?.(relative);
			walkFrom({
				...walk,
				directory: `${directory}/${entry.name}`,
				relativePrefix: `${relative}/`,
			});
		} else if (filter.accept(entry.name)) {
			results.push(relative);
		}
	}
}
