import type { Buffer } from "node:buffer";
import * as path from "node:path";
import process from "node:process";

import type {
	CoverageFileOwnership,
	CoverageOwnership,
	GeneratedFileOwnership,
	OwnershipIssue,
} from "../config/config-types.ts";
import {
	coverageKeyOf,
	createCoverageUniverseMatcher,
} from "../coverage-data/coverage-universe.ts";
import type { FileOrigin } from "../coverage-data/manifest/manifest.ts";
import { isFileNotFound } from "../file-system/file-not-found.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { hashBuffer } from "../file-system/hash.ts";
import { isAbsolutePath, normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import { isInstrumentableFile } from "./discover-files.ts";

/** Looks up the declared origin of each Luau file. */
export interface FileOriginResolver {
	/**
	 * The TypeScript source path a generated Luau file declares, as
	 * `coverageOwnership` spells it, relative to `rootDir`.
	 */
	declaredSourceOf: (luauPath: string) => string | undefined;
	/** The origin declared for a Luau file, or undefined when none is. */
	originOf: (luauPath: string) => FileOrigin | undefined;
	/** The path of a Luau file relative to `rootDir`. */
	relativePath: (luauPath: string) => string;
}

interface CoverageOriginSettings {
	coverageOwnership?: CoverageOwnership | undefined;
	ignore: Array<string>;
	include: Array<string> | undefined;
	rootDir: string;
}

interface ResolveFileOriginsOptions {
	declaration: CoverageOwnership;
	fileSystem: FileSystem;
	isSelected: (sourcePath: string) => boolean;
	rootDir: string;
}

interface DeclaredFile {
	absolute: string;
	entry: CoverageFileOwnership;
}

interface EvidenceContext {
	anchor: string;
	fileSystem: FileSystem;
}

type Evidence = { bytes: Buffer } | { reason: string };

/**
 * Thrown before tests run when `coverageOwnership` evidence for a selected
 * file is missing, stale, conflicting, or unsupported.
 */
export class CoverageOwnershipError extends Error {
	/** Every rejected file, in declaration order. */
	public readonly issues: ReadonlyArray<OwnershipIssue>;
	public override readonly name = "CoverageOwnershipError";

	constructor(issues: ReadonlyArray<OwnershipIssue>) {
		const lines = issues.map((issue) => `  ${issue.path}: ${issue.reason}`);
		super(`coverageOwnership rejected ${String(issues.length)} file(s):\n${lines.join("\n")}`);
		this.issues = issues;
	}
}

const NATIVE = { kind: "native" } satisfies FileOrigin;

export function resolveConfiguredOrigins(
	{ coverageOwnership, ignore, include, rootDir }: CoverageOriginSettings,
	fileSystem: FileSystem,
): FileOriginResolver | undefined {
	if (coverageOwnership === undefined) {
		return undefined;
	}

	const isSelected =
		include?.length === 0
			? () => true
			: createCoverageUniverseMatcher({ ignore, include, rootDir });
	return resolveFileOrigins({ declaration: coverageOwnership, fileSystem, isSelected, rootDir });
}

function declaredPaths(entry: CoverageFileOwnership): Array<string> {
	return entry.origin === "native"
		? [entry.path]
		: [entry.path, entry.source.path, entry.sourceMap.path];
}

function isCanonical(candidate: string): boolean {
	return (
		!isAbsolutePath(candidate) &&
		!candidate.includes("\\") &&
		path.posix.normalize(candidate) === candidate &&
		candidate !== "." &&
		!candidate.startsWith("../")
	);
}

function indexDeclaration({
	anchor,
	declaration,
	issues,
}: {
	anchor: string;
	declaration: CoverageOwnership;
	issues: Array<OwnershipIssue>;
}): Map<string, DeclaredFile> {
	const declared = new Map<string, DeclaredFile>();
	const duplicated = new Map<string, CoverageFileOwnership>();

	for (const entry of declaration.files) {
		const nonCanonical = declaredPaths(entry).find((candidate) => !isCanonical(candidate));
		if (nonCanonical !== undefined) {
			const reason = `path "${nonCanonical}" is not a normalized path inside rootDir`;
			issues.push({ path: entry.path, reason });
			continue;
		}

		const absolute = path.posix.join(anchor, entry.path);
		if (declared.has(absolute)) {
			duplicated.set(absolute, entry);
		}

		declared.set(absolute, { absolute, entry });
	}

	for (const entry of duplicated.values()) {
		issues.push({ path: entry.path, reason: "declared more than once" });
	}

	return declared;
}

function isSelectedGenerated({
	absolute,
	anchor,
	entry,
	isSelected,
}: {
	absolute: string;
	anchor: string;
	entry: GeneratedFileOwnership;
	isSelected: (sourcePath: string) => boolean;
}): boolean {
	return (
		isInstrumentableFile(path.posix.basename(absolute)) &&
		isSelected(path.posix.join(anchor, entry.source.path))
	);
}

function readBytes(fileSystem: FileSystem, filePath: string): Buffer | undefined {
	try {
		return fileSystem.readFileSync(path.resolve(filePath));
	} catch (err) {
		if (isFileNotFound(err)) {
			return undefined;
		}

		throw err;
	}
}

function readEvidence(
	{ path: relativePath, sha256 }: { path: string; sha256: string },
	{ anchor, fileSystem, label }: EvidenceContext & { label: string },
): Evidence {
	const bytes = readBytes(fileSystem, path.posix.join(anchor, relativePath));
	if (bytes === undefined) {
		return { reason: `missing ${label} ${relativePath}` };
	}

	return hashBuffer(bytes) === sha256
		? { bytes }
		: { reason: `stale ${label}: its bytes differ from the build` };
}

function parseSourceMap(text: string): Record<string, JSONValue> | string {
	let parsed: JSONValue;
	try {
		parsed = JSON.parse(text);
	} catch {
		return "unsupported source map: not JSON";
	}

	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return "unsupported source map: not an object";
	}

	return parsed["version"] === 3 ? parsed : "unsupported source map: version is not 3";
}

function checkSourceMap({
	source,
	sourceMap,
	sourceMapPath,
	sourcePath,
}: {
	source: string;
	sourceMap: string;
	sourceMapPath: string;
	sourcePath: string;
}): string | undefined {
	const parsed = parseSourceMap(sourceMap);
	if (typeof parsed === "string") {
		return parsed;
	}

	const { sourceRoot, sources, sourcesContent } = parsed;
	if (!Array.isArray(sources) || sources.length !== 1 || typeof sources[0] !== "string") {
		return "unsupported source map: it must name exactly one source";
	}

	const root = typeof sourceRoot === "string" ? normalizeWindowsPath(sourceRoot) : "";
	const named = path.posix.join(
		path.posix.dirname(sourceMapPath),
		root,
		normalizeWindowsPath(sources[0]),
	);
	if (named !== sourcePath) {
		return `conflicting source map: it names ${named}, not the declared source`;
	}

	const embedded = Array.isArray(sourcesContent) ? sourcesContent[0] : undefined;
	return typeof embedded === "string" && embedded !== source
		? "stale source map: its embedded source differs from the source"
		: undefined;
}

function checkGenerated(
	entry: GeneratedFileOwnership,
	context: EvidenceContext,
): Array<OwnershipIssue> {
	const luau = readEvidence(entry, { ...context, label: "Luau file" });
	const source = readEvidence(entry.source, { ...context, label: "source" });
	const sourceMap = readEvidence(entry.sourceMap, { ...context, label: "source map" });
	if (!("bytes" in luau) || !("bytes" in source) || !("bytes" in sourceMap)) {
		return [luau, source, sourceMap]
			.filter((evidence) => "reason" in evidence)
			.map((evidence) => ({ path: entry.path, reason: evidence.reason }));
	}

	const reason = checkSourceMap({
		source: source.bytes.toString("utf-8"),
		sourceMap: sourceMap.bytes.toString("utf-8"),
		sourceMapPath: path.posix.join(context.anchor, entry.sourceMap.path),
		sourcePath: path.posix.join(context.anchor, entry.source.path),
	});
	return reason === undefined ? [] : [{ path: entry.path, reason }];
}

function toGeneratedOrigin(
	entry: GeneratedFileOwnership,
	{ anchor, spellAbsolute }: { anchor: string; spellAbsolute: boolean },
): FileOrigin {
	const cwd = normalizeWindowsPath(process.cwd());
	function spell(relativePath: string): string {
		const absolute = path.posix.join(anchor, relativePath);
		return spellAbsolute ? absolute : path.posix.relative(cwd, absolute);
	}

	return {
		kind: "generated",
		sourceHash: entry.source.sha256,
		sourceMapHash: entry.sourceMap.sha256,
		sourceMapPath: spell(entry.sourceMap.path),
		sourcePath: spell(entry.source.path),
	};
}

function declaredResolver({
	anchor,
	complete,
	declared,
}: {
	anchor: string;
	complete: boolean;
	declared: Map<string, DeclaredFile>;
}): FileOriginResolver {
	return {
		declaredSourceOf: (luauPath) => {
			const { entry } = declared.get(coverageKeyOf(luauPath, process.cwd())) ?? {};
			return entry?.origin === "generated" ? entry.source.path : undefined;
		},
		originOf: (luauPath) => {
			const found = declared.get(coverageKeyOf(luauPath, process.cwd()));
			if (found === undefined) {
				return complete ? NATIVE : undefined;
			}

			return found.entry.origin === "native"
				? NATIVE
				: toGeneratedOrigin(found.entry, {
						anchor,
						spellAbsolute: isAbsolutePath(luauPath),
					});
		},
		relativePath: (luauPath) => {
			return path.posix.relative(anchor, coverageKeyOf(luauPath, process.cwd()));
		},
	};
}

function resolveFileOrigins({
	declaration,
	fileSystem,
	isSelected,
	rootDir,
}: ResolveFileOriginsOptions): FileOriginResolver {
	const anchor = normalizeWindowsPath(path.resolve(rootDir));
	const issues: Array<OwnershipIssue> = [...(declaration.issues ?? [])];
	const declared = indexDeclaration({ anchor, declaration, issues });

	for (const { absolute, entry } of declared.values()) {
		if (
			entry.origin === "generated" &&
			isSelectedGenerated({ absolute, anchor, entry, isSelected })
		) {
			issues.push(...checkGenerated(entry, { anchor, fileSystem }));
		}
	}

	if (issues.length > 0) {
		throw new CoverageOwnershipError(issues);
	}

	return declaredResolver({ anchor, complete: declaration.complete, declared });
}
