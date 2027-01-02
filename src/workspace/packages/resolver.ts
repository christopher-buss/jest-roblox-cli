import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import { createGlobCache, type GlobCache, matchesGlobPattern } from "../../paths/glob.ts";
import { normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";
import {
	matchUnderPatterns,
	PACKAGE_JSON_LEAF,
	pnpmPackages,
	readPackageJsonName,
} from "../enumeration/pnpm-packages.ts";

const JEST_CONFIG_MARKER = /^jest\.config\.[^.]+$/;

const JEST_CONFIG_LEAF = "jest.config.*";

export interface PackageInfo {
	name: string;
	packageDirectory: string;
}

export interface EnumerationOptions {
	exclude?: Array<string> | undefined;
	fileSystem: FileSystem;
	patterns?: Array<string> | undefined;
}

export interface ResolvePackagesOptions {
	fileSystem: FileSystem;
	patterns?: Array<string> | undefined;
}

interface WorkspaceWalk {
	fileSystem: FileSystem;
	workspaceRoot: string;
}

export function excludePackages({
	exclude,
	packages,
	workspaceRoot,
}: {
	readonly exclude: Array<string> | undefined;
	readonly packages: Array<PackageInfo>;
	readonly workspaceRoot: string;
}): Array<PackageInfo> {
	if (exclude === undefined || exclude.length === 0) {
		return packages;
	}

	return packages.filter((info) => {
		const relative = normalizeWindowsPath(path.relative(workspaceRoot, info.packageDirectory));
		return exclude.every((pattern) => !matchesGlobPattern(relative, pattern));
	});
}

export function enumerateWorkspacePackages(
	workspaceRoot: string,
	{ exclude, fileSystem, patterns }: EnumerationOptions,
): Array<PackageInfo> {
	const cache = createGlobCache([PACKAGE_JSON_LEAF, JEST_CONFIG_LEAF]);
	const candidates =
		patterns !== undefined
			? enumerateFromGlobs({
					cache,
					fileSystem,
					patterns,
					workspaceRoot,
				})
			: pnpmPackages({
					cache,
					fileSystem,
					names: [],
					workspaceRoot,
				});
	const testable = withJestConfig({
		cache,
		fileSystem,
		packages: candidates,
		workspaceRoot,
	});
	// Check duplicates after the exclude, not before.
	const selected = excludePackages({
		exclude,
		packages: testable,
		workspaceRoot,
	});
	assertNoDuplicateNames(selected, workspaceRoot);
	return selected;
}

export function resolvePackages({
	fileSystem,
	names,
	patterns,
	workspaceRoot,
}: ResolvePackagesOptions & {
	readonly names: Array<string>;
	readonly workspaceRoot: string;
}): Array<PackageInfo> {
	const packages =
		patterns !== undefined
			? enumerateFromGlobs({ fileSystem, patterns, workspaceRoot })
			: pnpmPackages({ fileSystem, names, workspaceRoot });
	assertNoDuplicateNames(packages, workspaceRoot);
	return names.map((name) => findOrThrow(packages, name));
}

function assertNoDuplicateNames(packages: Array<PackageInfo>, workspaceRoot: string): void {
	const byName = new Map<string, Array<string>>();
	for (const packageInfo of packages) {
		const relative = normalizeWindowsPath(
			path.relative(workspaceRoot, packageInfo.packageDirectory),
		);
		const list = byName.getOrInsert(packageInfo.name, []);
		list.push(relative === "" ? "." : relative);
	}

	for (const [name, paths] of byName) {
		if (paths.length > 1) {
			const sorted = paths.toSorted();
			throw new Error(
				`Duplicate package name "${name}" from ${sorted.join(" and ")}. ` +
					"Add a package.json with a unique `name`, or rename a directory.",
			);
		}
	}
}

function inferPackageName(fileSystem: FileSystem, packageDirectory: string): string {
	const packageJsonPath = path.join(packageDirectory, PACKAGE_JSON_LEAF);
	return readPackageJsonName(packageJsonPath, fileSystem) ?? path.basename(packageDirectory);
}

function collectPackagesFromMatches({
	fileSystem,
	matches,
	packages,
	seenDirectories,
	workspaceRoot,
}: WorkspaceWalk & {
	readonly matches: Array<string>;
	readonly packages: Array<PackageInfo>;
	readonly seenDirectories: Set<string>;
}): void {
	for (const match of matches) {
		if (!JEST_CONFIG_MARKER.test(path.basename(match))) {
			continue;
		}

		const packageDirectory = path.dirname(path.join(workspaceRoot, match));
		if (seenDirectories.has(packageDirectory)) {
			continue;
		}

		seenDirectories.add(packageDirectory);
		packages.push({ name: inferPackageName(fileSystem, packageDirectory), packageDirectory });
	}
}

function enumerateFromGlobs({
	cache,
	fileSystem,
	patterns,
	workspaceRoot,
}: {
	readonly cache?: GlobCache | undefined;
	readonly fileSystem: FileSystem;
	readonly patterns: Array<string>;
	readonly workspaceRoot: string;
}): Array<PackageInfo> {
	const seenDirectories = new Set<string>();
	const packages: Array<PackageInfo> = [];

	collectPackagesFromMatches({
		fileSystem,
		matches: matchUnderPatterns({
			cache,
			fileSystem,
			leaf: JEST_CONFIG_LEAF,
			patterns,
			workspaceRoot,
		}),
		packages,
		seenDirectories,
		workspaceRoot,
	});

	return packages;
}

function withJestConfig({
	cache,
	fileSystem,
	packages,
	workspaceRoot,
}: {
	readonly cache: GlobCache;
	readonly fileSystem: FileSystem;
	readonly packages: Array<PackageInfo>;
	readonly workspaceRoot: string;
}): Array<PackageInfo> {
	const configDirectories = new Set(
		matchUnderPatterns({
			cache,
			fileSystem,
			leaf: JEST_CONFIG_LEAF,
			patterns: ["**"],
			workspaceRoot,
		})
			.filter((match) => JEST_CONFIG_MARKER.test(path.basename(match)))
			.map((match) => path.dirname(path.join(workspaceRoot, match))),
	);
	return packages.filter((info) => configDirectories.has(info.packageDirectory));
}

function findByName(packages: Array<PackageInfo>, name: string): PackageInfo | undefined {
	return packages.find((candidate) => candidate.name === name);
}

function findOrThrow(packages: Array<PackageInfo>, name: string): PackageInfo {
	const match = findByName(packages, name);
	if (match !== undefined) {
		return match;
	}

	const names = packages.map((candidate) => candidate.name).join(", ");
	throw new Error(`Package "${name}" not found in workspace. Available: ${names}`);
}
