import * as path from "node:path";

import { normalizeWindowsPath } from "../utils/normalize-windows-path.ts";
import { sourceTwinOf } from "../utils/test-file-kind.ts";
import type { MappedCoverageResult } from "./mapper-types.ts";

/** Decides whether a source file shows in the agent text table. */
export type CoverageDisplayPredicate = (normalizedAbsolutePath: string) => boolean;

export function sourceTwinFilter(
	testFiles: ReadonlyArray<string>,
	rootDirectory: string,
): CoverageDisplayPredicate {
	const twins = new Set(
		testFiles.map((file) => {
			const absolute = normalizeWindowsPath(path.resolve(rootDirectory, file));
			return sourceTwinOf(absolute);
		}),
	);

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

export function narrowMappedForAgentTable(
	mapped: MappedCoverageResult,
	predicate: CoverageDisplayPredicate,
): MappedCoverageResult {
	const files = Object.fromEntries(
		Object.entries(mapped.files).filter(([filePath]) => {
			// Path resolution must match `filterCoverageUniverse`.
			return predicate(normalizeWindowsPath(path.resolve(filePath)));
		}),
	);

	return { files };
}
