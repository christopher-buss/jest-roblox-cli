import { getTsconfig } from "get-tsconfig";
import * as path from "node:path";

import type { FileSystem } from "../file-system/file-system.ts";
import { normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import { isTsSource, stripTsExtension } from "../test-files/extensions.ts";

/** The source and output roots of one tsconfig. */
export interface TsconfigMapping {
	/** The compiled output root. */
	outDir: string;
	/** The TypeScript source root. */
	rootDir: string;
}

interface TsconfigCompilerOptions {
	outDir?: string;
	rootDir?: null | string;
	rootDirs?: Array<string>;
}

const INDEX_STEM = /(^|\/)index(\.[^/]*)?$/;
const TSCONFIG_FILENAME = /^tsconfig.*\.json$/i;

/** How a tsconfig is located and parsed. */
export type TsconfigReader = typeof getTsconfig;

export const nodeTsconfigReader: TsconfigReader = getTsconfig;

/** The output and source directories one tsconfig declares. */
export interface TsconfigDirectories {
	/** Compiled output directory, if known. */
	outDir: string | undefined;
	/** Source root directory, if known. */
	rootDir: string | undefined;
}

/** Mappings keyed by the `rootDir` they were read from; one per pass. */
export type TsconfigMappingCache = Map<string, Array<TsconfigMapping>>;

export interface TsconfigMappingsOptions {
	cache?: TsconfigMappingCache | undefined;
	fileSystem: FileSystem;
	projectRoot: string;
	tsconfigReader: TsconfigReader;
}

export interface FindMappingOptions {
	readonly key?: "outDir" | "rootDir";
	readonly filePath: string;
	readonly mappings: ReadonlyArray<TsconfigMapping>;
}

export interface SourceOutputOptions {
	readonly mappings: ReadonlyArray<TsconfigMapping>;
	readonly projectRoot: string;
	readonly sourceFile: string;
}

export interface ReplacePrefixOptions {
	readonly filePath: string;
	readonly from: string;
	readonly to: string;
}

export function createTsconfigMappingCache(): TsconfigMappingCache {
	return new Map();
}

export function isLuauProject(
	testFiles: ReadonlyArray<string>,
	tsconfigMappings: ReadonlyArray<TsconfigMapping>,
): boolean {
	return tsconfigMappings.length === 0 && testFiles.every((file) => !isTsSource(file));
}

export function resolveAllTsconfigMappings({
	cache,
	fileSystem,
	projectRoot,
	tsconfigReader,
}: TsconfigMappingsOptions): Array<TsconfigMapping> {
	const resolvedRoot = path.resolve(projectRoot);
	const cached = cache?.get(resolvedRoot);
	if (cached !== undefined) {
		return cached;
	}

	const mappings = scanTsconfigMappings({ fileSystem, resolvedRoot, tsconfigReader });
	cache?.set(resolvedRoot, mappings);
	return mappings;
}

/**
 * Resolve the project's out and root directories from its local tsconfig.
 * @param projectRoot - Project root to read from.
 * @param tsconfigReader - Reader for tsconfig files.
 * @returns The directories, or both undefined without local compiler options.
 */
export function resolveTsconfigDirectories(
	projectRoot: string,
	tsconfigReader: TsconfigReader,
): TsconfigDirectories {
	const tsconfig =
		tsconfigReader(projectRoot, "tsconfig.lib.json") ?? tsconfigReader(projectRoot);

	// getTsconfig walks up into parent directories.
	const tsconfigDirectory =
		tsconfig !== null ? path.dirname(path.resolve(tsconfig.path)) : undefined;
	const resolvedRoot = path.resolve(projectRoot);
	const relativeTsconfigDirectory =
		tsconfigDirectory === undefined
			? undefined
			: path.relative(resolvedRoot, tsconfigDirectory);
	const isLocal =
		relativeTsconfigDirectory !== undefined &&
		!relativeTsconfigDirectory.startsWith("..") &&
		!path.isAbsolute(relativeTsconfigDirectory);

	if (!isLocal || tsconfig?.config.compilerOptions === undefined) {
		return { outDir: undefined, rootDir: undefined };
	}

	const outDirectory = tsconfig.config.compilerOptions.outDir ?? "out";
	const rootDirectory = tsconfig.config.compilerOptions.rootDir ?? "src";

	return {
		outDir: normalizeDirectoryPath(outDirectory),
		rootDir: normalizeDirectoryPath(rootDirectory),
	};
}

export function findMapping({
	key = "outDir",
	filePath,
	mappings,
}: FindMappingOptions): TsconfigMapping | undefined {
	let best: TsconfigMapping | undefined;
	let bestLength = -1;

	for (const mapping of mappings) {
		const prefix = mapping[key];
		const isMatch = filePath === prefix || filePath.startsWith(`${prefix}/`);

		if (!isMatch || prefix.length <= bestLength) {
			continue;
		}

		best = mapping;
		bestLength = prefix.length;
	}

	return best;
}

export function replacePrefix({ filePath, from, to }: ReplacePrefixOptions): string {
	if (filePath === from) {
		return to;
	}

	if (from === ".") {
		const rest = filePath.startsWith("./") ? filePath.slice(2) : filePath;
		return `${to}/${rest}`;
	}

	if (filePath.startsWith(`${from}/`)) {
		return `${to}${filePath.slice(from.length)}`;
	}

	return filePath;
}

export function toInstanceStem(filePath: string): string {
	const stripped = stripTsExtension(filePath);
	return isTsSource(filePath) ? stripped.replace(INDEX_STEM, "$1init$2") : stripped;
}

export function toOutputStems({
	mappings,
	projectRoot,
	sourceFile,
}: SourceOutputOptions): Array<string> {
	const stem = toInstanceStem(
		normalizeWindowsPath(path.relative(projectRoot, path.resolve(projectRoot, sourceFile))),
	);
	return mappings
		.filter((mapping) => isUnder(stem, mapping.rootDir))
		.map((mapping) => {
			return replacePrefix({ filePath: stem, from: mapping.rootDir, to: mapping.outDir });
		});
}

function normalizeDirectoryPath(directory: string): string {
	return normalizeWindowsPath(path.normalize(directory));
}

function parseTsconfigMappings(
	options: TsconfigCompilerOptions,
	declaredOutDirectory: string,
): Array<TsconfigMapping> {
	const outDirectory = normalizeDirectoryPath(declaredOutDirectory);

	if (options.rootDirs !== undefined && options.rootDirs.length > 0) {
		const normalized = options.rootDirs.map((directory) => normalizeDirectoryPath(directory));
		const commonAncestor = normalized.reduce((ancestor, directory) => {
			const parts = ancestor.split("/");
			const directoryParts = directory.split("/");
			const common: Array<string> = [];
			for (const [index, part] of parts.entries()) {
				if (part !== directoryParts[index]) {
					break;
				}

				common.push(part);
			}

			return common.join("/");
		});
		return [{ outDir: outDirectory, rootDir: commonAncestor || "." }];
	}

	if (options.rootDir === null) {
		return [];
	}

	return [{ outDir: outDirectory, rootDir: normalizeDirectoryPath(options.rootDir ?? "src") }];
}

function scanTsconfigMappings({
	fileSystem,
	resolvedRoot,
	tsconfigReader,
}: {
	fileSystem: FileSystem;
	resolvedRoot: string;
	tsconfigReader: TsconfigReader;
}): Array<TsconfigMapping> {
	let files: Array<string>;
	try {
		files = fileSystem.readdirSync(resolvedRoot).filter((file) => TSCONFIG_FILENAME.test(file));
	} catch {
		return [];
	}

	const seen = new Set<string>();
	const mappings: Array<TsconfigMapping> = [];

	for (const file of files) {
		const tsconfig = tsconfigReader(resolvedRoot, file);
		const compilerOptions = tsconfig?.config.compilerOptions;
		const outDirectory = compilerOptions?.outDir;
		if (compilerOptions === undefined || outDirectory === undefined) {
			continue;
		}

		const parsed = parseTsconfigMappings(compilerOptions, outDirectory);
		for (const entry of parsed) {
			const key = `${entry.outDir}:${entry.rootDir}`;
			if (seen.has(key)) {
				continue;
			}

			seen.add(key);
			mappings.push(entry);
		}
	}

	mappings.sort((a, b) => b.outDir.length - a.outDir.length);

	return mappings;
}

function isUnder(filePath: string, directory: string): boolean {
	if (directory === ".") {
		return !filePath.startsWith("../");
	}

	return filePath === directory || filePath.startsWith(`${directory}/`);
}
