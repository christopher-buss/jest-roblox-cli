import process from "node:process";

import { coverageKeyOf } from "../coverage-data/coverage-universe.ts";
import { normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import { sourceTwinOf } from "../test-files/test-file-kind.ts";
import type { MappedCoverageResult } from "./mapper/mapper.ts";

/** Decides whether a source file shows in the agent text table. */
export type CoverageDisplayPredicate = (normalizedAbsolutePath: string) => boolean;

export function sourceTwinFilter(
	testFiles: ReadonlyArray<string>,
	rootDirectory: string,
): CoverageDisplayPredicate {
	const base = coverageKeyOf(rootDirectory, process.cwd());
	const twins = new Set(testFiles.map((file) => sourceTwinOf(coverageKeyOf(file, base))));

	return (candidate) => twins.has(candidate);
}

export function projectRootFilter(roots: ReadonlyArray<string>): CoverageDisplayPredicate {
	const normalizedRoots = roots.map((root) => normalizeWindowsPath(root));

	return (candidate) => {
		return normalizedRoots.some(
			(root) => candidate === root || candidate.startsWith(`${root}/`),
		);
	};
}

export function positionalFileFilter(
	files: ReadonlyArray<string>,
	fileBase: string,
): CoverageDisplayPredicate {
	const base = coverageKeyOf(fileBase, process.cwd());
	const keys = files.map((file) => coverageKeyOf(file, base));
	const twins = new Set(keys.map((key) => sourceTwinOf(key)));
	const isInDirectory = projectRootFilter(keys.filter((key) => sourceTwinOf(key) === key));

	return (candidate) => twins.has(candidate) || isInDirectory(candidate);
}

export function narrowMappedForAgentTable(
	mapped: MappedCoverageResult,
	predicate: CoverageDisplayPredicate,
): MappedCoverageResult {
	const cwd = process.cwd();
	const files = Object.fromEntries(
		Object.entries(mapped.files).filter(([filePath]) => {
			return predicate(coverageKeyOf(filePath, cwd));
		}),
	);

	return { files };
}
