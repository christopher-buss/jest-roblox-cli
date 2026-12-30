import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";

import * as path from "node:path";

import type { CoverageMap } from "../../coverage-data/coverage-map.ts";
import { readCoverageMap } from "../../coverage-data/coverage-map.ts";
import type { CoverageManifest } from "../../coverage-data/manifest/manifest.ts";
import { readUnlessMissing } from "../../coverage-data/manifest/parse.ts";
import type { RawCoverageData } from "../../coverage-data/raw/raw-coverage.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { nodeFileSystem } from "../../file-system/file-system.ts";
import { mapAuthoredFile } from "./authored.ts";
import { passthroughFile } from "./passthrough.ts";
import type { PendingCoverage } from "./pending.ts";
import { buildMappedResult, createPendingCoverage } from "./pending.ts";
import { mapSourceMappedFile } from "./source-mapped.ts";

/** A position in a source file. */
export interface MappedPosition {
	/** Column of the position. */
	column: number;
	/** Line of the position. */
	line: number;
}

/** A range in a source file. */
export interface MappedSpan {
	/** Where the range ends. */
	end: MappedPosition;
	/** Where the range starts. */
	start: MappedPosition;
}

/** Istanbul-shaped coverage for one source file. */
export interface MappedFileCoverage {
	/** Per-arm hit counts, keyed by branch id. */
	b: Record<string, Array<number>>;
	/** Branch spans and arm locations, keyed by branch id. */
	branchMap: Record<
		string,
		{
			/** Span from the first arm's start to the last arm's end. */
			loc: MappedSpan;
			/** One span per arm, in arm order. */
			locations: Array<MappedSpan>;
			/** Istanbul branch kind. */
			type: string;
		}
	>;
	/** Hit counts, keyed by function id. */
	f: Record<string, number>;
	/** Function names and spans, keyed by function id. */
	fnMap: Record<
		string,
		{
			/** Span of the function. */
			loc: MappedSpan;
			/** Function name as reported. */
			name: string;
		}
	>;
	/** Source file path the coverage belongs to. */
	path: string;
	/** Hit counts, keyed by statement id. */
	s: Record<string, number>;
	/** Statement spans, keyed by statement id. */
	statementMap: Record<string, MappedSpan>;
}

/** Mapped coverage for every source file. */
export interface MappedCoverageResult {
	/** Per-file coverage, keyed by source path. */
	files: Record<string, MappedFileCoverage>;
}

/** Maps a generated position back to its original source position. */
export type PositionResolver = (position: GeneratedPosition) => OriginalPosition;

export interface FileResources {
	coverageMap: CoverageMap;
	resolvePosition: PositionResolver | undefined;
	sourceKey: string;
	sourceMapDirectory: string;
}

/**
 * Inputs to {@link mapCoverageToTypeScript}.
 */
export interface CoverageMappingOptions {
	/** Runtime hit counts keyed by manifest file key. */
	coverageData: RawCoverageData;
	/** Filesystem the maps are read from. */
	fileSystem?: FileSystem;
	/** Coverage Manifest naming every instrumented file. */
	manifest: CoverageManifest;
	/** Builds a position resolver from raw source map JSON. */
	traceMapFactory?: TraceMapFactory;
}

export type CoverageMapper = typeof mapCoverageToTypeScript;

/** The source position a generated position maps to, or all nulls when none. */
type OriginalPosition =
	| {
			/** Column in the source file. */
			column: number;
			/** Line in the source file. */
			line: number;
			/** Source file, or null when the map names none. */
			source: null | string;
	  }
	| {
			/** No mapping. */
			column: null;
			/** No mapping. */
			line: null;
			/** No mapping. */
			source: null;
	  };

/** A position in the generated Luau file. */
interface GeneratedPosition {
	/** Column in the generated file. */
	column: number;
	/** Line in the generated file. */
	line: number;
}

/** Builds a position resolver from a raw source map. */
type TraceMapFactory = (rawSourceMap: string) => PositionResolver;

class CoverageMapMalformedError extends Error {
	public readonly coverageMapPath: string;

	constructor(coverageMapPath: string) {
		super(
			`Coverage map at ${coverageMapPath} is malformed or invalid (re-run with \`--coverage\`)`,
		);
		this.coverageMapPath = coverageMapPath;
	}
}

/**
 * Map runtime Luau hits onto the original sources through each file's coverage
 * map and source map, zero-filling files no test reached.
 * @param options - Hits, manifest, filesystem and source map factory.
 * @returns Istanbul file coverage keyed by original source path.
 * @throws {CoverageMapMalformedError} When a coverage map exists but is invalid.
 * @throws {Error} When a source map exists but cannot be parsed.
 */
export function mapCoverageToTypeScript({
	coverageData,
	fileSystem = nodeFileSystem,
	manifest,
	traceMapFactory = traceMappingFactory,
}: CoverageMappingOptions): MappedCoverageResult {
	const pending = createPendingCoverage();

	for (const [fileKey, record] of Object.entries(manifest.files)) {
		const resources = loadFileResources({ fileSystem, record, traceMapFactory });
		if (resources === undefined) {
			continue;
		}

		mapFile({ fileCoverage: coverageData[fileKey] ?? { s: {} }, pending, record, resources });
	}

	return buildMappedResult(pending);
}

function mapFile({
	fileCoverage,
	pending,
	record,
	resources,
}: {
	fileCoverage: RawCoverageData[string];
	pending: PendingCoverage;
	record: CoverageManifest["files"][string];
	resources: FileResources;
}): void {
	const { coverageMap, resolvePosition, sourceMapDirectory } = resources;
	if (resolvePosition === undefined) {
		passthroughFile({ fileCoverage, pending, resources });
		return;
	}

	if (coverageMap.authored !== undefined && record.origin?.kind === "generated") {
		const { authored } = coverageMap;
		const { sourcePath } = record.origin;
		mapAuthoredFile({ authored, fileCoverage, pending, sourceMapDirectory, sourcePath });
		return;
	}

	mapSourceMappedFile({
		fileCoverage,
		pending,
		resources: { coverageMap, resolvePosition, sourceMapDirectory },
	});
}

function traceMappingFactory(rawSourceMap: string): PositionResolver {
	const traceMap = new TraceMap(rawSourceMap);
	return (position) => originalPositionFor(traceMap, position);
}

function parseSourceMap({
	raw,
	sourceMapPath,
	traceMapFactory,
}: {
	raw: string;
	sourceMapPath: string;
	traceMapFactory: TraceMapFactory;
}): PositionResolver {
	try {
		return traceMapFactory(raw);
	} catch (err) {
		throw new Error(
			`Source map at ${sourceMapPath} is malformed (re-run with \`--coverage\`)`,
			{
				cause: err,
			},
		);
	}
}

function bindDeclaredSource(
	resolvePosition: PositionResolver,
	origin: CoverageManifest["files"][string]["origin"],
): PositionResolver {
	if (origin?.kind !== "generated") {
		return resolvePosition;
	}

	return (position) => {
		const mapped = resolvePosition(position);
		return mapped.source === null ? mapped : { ...mapped, source: origin.sourcePath };
	};
}

function readRecordSourceMap(
	record: CoverageManifest["files"][string],
	fileSystem: FileSystem,
): string | undefined {
	if (record.origin?.kind === "native") {
		return undefined;
	}

	const raw = readUnlessMissing(record.sourceMapPath, fileSystem);
	if (raw === undefined && record.origin?.kind === "generated") {
		throw new Error(
			`Source map at ${record.sourceMapPath} for generated file ${record.key} is missing (re-run with \`--coverage\`)`,
		);
	}

	return raw;
}

function loadFileResources({
	fileSystem,
	record,
	traceMapFactory,
}: {
	fileSystem: FileSystem;
	record: CoverageManifest["files"][string];
	traceMapFactory: TraceMapFactory;
}): FileResources | undefined {
	const result = readCoverageMap(record.coverageMapPath, fileSystem);
	if (result.kind === "missing") {
		return undefined;
	}

	if (result.kind === "invalid") {
		throw new CoverageMapMalformedError(record.coverageMapPath);
	}

	const sourceMapRaw = readRecordSourceMap(record, fileSystem);
	const resolvePosition =
		sourceMapRaw === undefined
			? undefined
			: bindDeclaredSource(
					parseSourceMap({
						raw: sourceMapRaw,
						sourceMapPath: record.sourceMapPath,
						traceMapFactory,
					}),
					record.origin,
				);

	const sourceMapDirectory = path.posix.dirname(record.sourceMapPath);

	return {
		coverageMap: result.map,
		resolvePosition,
		sourceKey: record.key,
		sourceMapDirectory,
	};
}
