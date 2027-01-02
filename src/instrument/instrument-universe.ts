import * as path from "node:path";

import type { CoverageUniverseFilter } from "../coverage-data/coverage-universe.ts";
import {
	createCoverageUniverseMatcher,
	hasCoverageIncludeList,
	resolveUniverseAnchor,
} from "../coverage-data/coverage-universe.ts";
import { resolveSourcePath } from "../coverage-data/source-path.ts";
import { isFileNotFound } from "../file-system/file-not-found.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { hashString } from "../file-system/hash.ts";
import { normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import type { FileOriginResolver } from "./file-origin.ts";

/** Which compiled Luau files to probe. */
export interface InstrumentUniverse {
	/** Stable digest of the patterns, for the incremental cache. */
	digest: string;
	/** Whether the compiled file at `luauPath` should be instrumented. */
	includes: (luauPath: string) => boolean;
}

export interface DeclaredUniverse {
	origins: FileOriginResolver | undefined;
	universe: InstrumentUniverse | undefined;
}

export function createInstrumentUniverse(
	filter: CoverageUniverseFilter & { origins?: FileOriginResolver | undefined },
	fileSystem: FileSystem,
): InstrumentUniverse | undefined {
	const { include, origins } = filter;
	if (!hasCoverageIncludeList(include)) {
		return undefined;
	}

	const ignore = filter.ignore ?? [];
	const anchor = resolveUniverseAnchor(filter.rootDir);
	const isInUniverse = createCoverageUniverseMatcher(filter);
	const decided = new Map<string, boolean>();

	return {
		digest: hashString(
			JSON.stringify({ anchor, ignore: ignore.toSorted(), include: include.toSorted() }),
		),
		includes: (luauPath) => {
			const wasDecided = decided.get(luauPath);
			if (wasDecided !== undefined) {
				return wasDecided;
			}

			const sources =
				declaredSourcePaths(origins, luauPath) ?? readSourcePaths(fileSystem, luauPath);
			const isIncluded = sources === undefined || sources.some(isInUniverse);
			decided.set(luauPath, isIncluded);
			return isIncluded;
		},
	};
}

function declaredSourcePaths(
	origins: FileOriginResolver | undefined,
	luauPath: string,
): Array<string> | undefined {
	const origin = origins?.originOf(luauPath);
	if (origin === undefined) {
		return undefined;
	}

	return [origin.kind === "native" ? normalizeWindowsPath(luauPath) : origin.sourcePath];
}

function readSourcePaths(fileSystem: FileSystem, luauPath: string): Array<string> | undefined {
	const sourceMapPath = `${luauPath}.map`;

	let raw: string;
	try {
		raw = fileSystem.readFileSync(sourceMapPath, "utf-8");
	} catch (err) {
		return isFileNotFound(err) ? [normalizeWindowsPath(luauPath)] : undefined;
	}

	let parsed: JSONValue;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return undefined;
	}

	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return undefined;
	}

	const { sources } = parsed;
	if (!Array.isArray(sources)) {
		return undefined;
	}

	const sourceMapDirectory = path.posix.dirname(normalizeWindowsPath(sourceMapPath));
	const resolved = sources
		.filter((source): source is string => typeof source === "string")
		.map((source) => resolveSourcePath(source, sourceMapDirectory));

	return resolved.length > 0 ? resolved : undefined;
}
