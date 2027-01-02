import * as path from "node:path";
import process from "node:process";

import { nodeFileSystem } from "../file-system/file-system.ts";
import type { PosixRoot } from "../paths/normalize-windows-path.ts";
import {
	isAbsolutePath,
	normalizeWindowsPath,
	rootPrefix,
	toPosixRoot,
} from "../paths/normalize-windows-path.ts";
import { compileGlobs } from "../paths/picomatch-cache.ts";

// cspell:ignore nonegate

export interface CoverageUniverseFilter {
	ignore?: Array<string> | undefined;
	include?: Array<string> | undefined;
	rootDir?: string | undefined;
}

const ENTRY_SCRIPT_EXCLUDES = ["!**/*.client.*", "!**/*.server.*"];

export function hasCoverageIncludeList(
	include: ReadonlyArray<string> | undefined,
): include is Array<string> {
	return include !== undefined && include.length > 0;
}

export function resolveUniverseAnchor(rootDirectory?: string): PosixRoot {
	// The instrument-time digest must call this; do not copy it. Not
	// `path.resolve`: off Linux it reads `D:/...` as relative.
	const cwd = normalizeWindowsPath(process.cwd());
	return toPosixRoot(toAnchorNamespace(rootDirectory ?? cwd, cwd));
}

export function coverageIgnoreMatcher(patterns: Array<string>): (filePath: string) => boolean {
	return compileGlobs(patterns, { contains: true, nonegate: true });
}

export function coverageKeyOf(filePath: string, base: string): string {
	return toAnchorNamespace(filePath, normalizeWindowsPath(base));
}

export function createCoverageUniverseMatcher(
	filter: CoverageUniverseFilter,
): (filePath: string) => boolean {
	const include = hasCoverageIncludeList(filter.include) ? filter.include : ENTRY_SCRIPT_EXCLUDES;

	const includePatterns = include.filter((pattern) => !pattern.startsWith("!"));
	const excludePatterns = include
		.filter((pattern) => pattern.startsWith("!"))
		.map((pattern) => pattern.slice(1));

	const isIncluded = includePatterns.length > 0 ? createGlobMatcher(includePatterns) : undefined;
	const isExcluded = createGlobMatcher(excludePatterns);
	const isIgnored = filter.ignore && coverageIgnoreMatcher(filter.ignore);

	const anchor = resolveUniverseAnchor(filter.rootDir);
	const anchorPrefix = rootPrefix(anchor);
	const cwd = process.cwd();
	return (filePath) => {
		const absolute = coverageKeyOf(filePath, cwd);
		// Stryker disable next-line MethodExpression: same path
		const relativePath = absolute.startsWith(anchorPrefix)
			? absolute.slice(anchorPrefix.length)
			: normalizeWindowsPath(path.relative(anchor, absolute));
		return (
			(isIncluded === undefined || isIncluded(relativePath)) &&
			!isExcluded(relativePath) &&
			isIgnored?.(relativePath) !== true
		);
	};
}

export function filterCoverageUniverse<T>(
	mapped: { files: Record<string, T> },
	filter: CoverageUniverseFilter,
): { files: Record<string, T> } {
	const isInUniverse = createCoverageUniverseMatcher(filter);
	const filtered = Object.fromEntries(
		Object.entries(mapped.files).filter(([filePath]) => isInUniverse(filePath)),
	);

	return { files: filtered };
}

export function narrowCoverageToFiles<T>({
	files,
	mapped,
	realpath = nodeFileSystem.realpathSync.native,
}: {
	files: ReadonlyArray<string>;
	mapped: {
		files: Record<string, T>;
	};
	realpath?: (file: string) => string;
}): {
	files: Record<string, T>;
} {
	const cwd = process.cwd();
	function toRealKey(file: string): string {
		const key = coverageKeyOf(file, cwd);
		try {
			return normalizeWindowsPath(realpath(key));
		} catch {
			return key;
		}
	}

	const kept = new Set(files.map(toRealKey));
	const narrowed = Object.fromEntries(
		Object.entries(mapped.files).filter(([filePath]) => kept.has(toRealKey(filePath))),
	);

	return { files: narrowed };
}

function toAnchorNamespace(filePath: string, cwd: string): string {
	const normalized = normalizeWindowsPath(filePath);
	return path.posix.normalize(
		isAbsolutePath(normalized) ? normalized : path.posix.join(cwd, normalized),
	);
}

function createGlobMatcher(patterns: Array<string>): (filePath: string) => boolean {
	const matchPath = compileGlobs(patterns, { nonegate: true });
	const matchBase = compileGlobs(patterns, { matchBase: true, nonegate: true });
	return (filePath) => matchPath(filePath) || matchBase(filePath);
}
