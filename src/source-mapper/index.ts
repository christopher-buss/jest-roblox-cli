import type { RojoProject } from "@isentinel/rojo-utils";

import assert from "node:assert/strict";

import type { FileSystem } from "../file-system/file-system.ts";
import { nodeFileSystem } from "../file-system/file-system.ts";
import type { TsconfigMapping } from "../tsconfig/tsconfig-mappings.ts";
import { findExpectationColumn } from "./column-finder.ts";
import { createFrameMapper, createLineMapper, type MappedFrame } from "./frame-mapper.ts";
import { createPathResolver, luauInitToIndex } from "./path-resolver.ts";
import type { StackFrame } from "./stack-parser.ts";
import { parseStack } from "./stack-parser.ts";
import { createV3Mapper } from "./v-3-mapper.ts";

const LEADING_SLASH = /^\//;

/** One stack frame of a failure, with its TypeScript origin when mapped. */
export interface MappedLocation {
	/** The frame's Luau line. */
	luauLine: number;
	/** The frame's Luau file path. */
	luauPath: string;
	/** The TypeScript source embedded in the map, when present. */
	sourceContent?: string | undefined;
	/** The mapped TypeScript column. */
	tsColumn?: number | undefined;
	/** The mapped TypeScript line. */
	tsLine?: number | undefined;
	/** The mapped TypeScript file path. */
	tsPath?: string | undefined;
}

/** Rewrites Luau stack frames to the sources they came from. */
export interface SourceMapper {
	/** Rewrite each resolvable frame in a failure message and list them. */
	mapFailureWithLocations(message: string): MappedFailure;
	/** The source line a Luau line of the test file came from. */
	mapTestFileLine(testFilePath: string, luauLine: number): number | undefined;
	/** The path to show for a test file: its source path, else the input. */
	resolveDisplayPath(testFilePath: string): string;
	/** The on-disk file a Jest test path resolves to, if any. */
	resolveTestFilePath(testFilePath: string): string | undefined;
}

export interface SourceMapperConfig {
	fileSystem: FileSystem;
	mappings: ReadonlyArray<TsconfigMapping>;
	rojoProject: RojoProject;
	rootDirectory?: string | undefined;
}

export interface SourceSnippet {
	column?: number | undefined;
	failureLine: number;
	lines: Array<{
		content: string;
		num: number;
	}>;
}

/** A failure message with its stack frames mapped back to source. */
interface MappedFailure {
	/** Source locations of the mapped frames, in stack order. */
	locations: Array<MappedLocation>;
	/** The failure message with each mapped frame rewritten. */
	message: string;
}

export function createSourceMapper({
	fileSystem,
	mappings,
	rojoProject,
	rootDirectory,
}: SourceMapperConfig): SourceMapper {
	const pathResolver = createPathResolver(rojoProject, { fileSystem, mappings, rootDirectory });

	const context = { fileSystem, pathResolver, v3Mapper: createV3Mapper(fileSystem) };
	const mapFrame = createFrameMapper(context);
	const mapLine = createLineMapper(context);

	return {
		mapFailureWithLocations(message): MappedFailure {
			return rewriteFrames(message, mapFrame);
		},

		mapTestFileLine(testFilePath, luauLine): number | undefined {
			return mapLine(toDataModelPath(testFilePath), luauLine);
		},

		resolveDisplayPath(testFilePath): string {
			const resolved = resolveTestFilePath(testFilePath) ?? testFilePath;
			return mappings.length > 0 ? luauInitToIndex(resolved) : resolved;
		},

		resolveTestFilePath,
	};

	function resolveTestFilePath(testFilePath: string): string | undefined {
		return pathResolver.resolve(toDataModelPath(testFilePath))?.filePath;
	}
}

export function combineSourceMappers(
	mappers: ReadonlyArray<SourceMapper>,
): SourceMapper | undefined {
	if (mappers.length === 0) {
		return undefined;
	}

	if (mappers.length === 1) {
		// oxlint-disable-next-line typescript/no-non-null-assertion -- length check
		return mappers[0]!;
	}

	return {
		mapFailureWithLocations(message): MappedFailure {
			return chainFailures(mappers, message);
		},

		mapTestFileLine(testFilePath, luauLine): number | undefined {
			return findOwningMapper(mappers, testFilePath)?.mapTestFileLine(testFilePath, luauLine);
		},

		resolveDisplayPath(testFilePath): string {
			return (
				findOwningMapper(mappers, testFilePath)?.resolveDisplayPath(testFilePath) ??
				testFilePath
			);
		},

		resolveTestFilePath(testFilePath): string | undefined {
			return findOwningMapper(mappers, testFilePath)?.resolveTestFilePath(testFilePath);
		},
	};
}

export function getSourceSnippet({
	column,
	context = 2,
	filePath,
	fileSystem = nodeFileSystem,
	line,
	sourceContent,
}: {
	column?: number | undefined;
	context?: number | undefined;
	filePath: string;
	fileSystem?: FileSystem;
	line: number;
	sourceContent?: string | undefined;
}): SourceSnippet | undefined {
	const content =
		sourceContent ??
		(fileSystem.existsSync(filePath) ? fileSystem.readFileSync(filePath, "utf-8") : undefined);
	if (content === undefined) {
		return undefined;
	}

	const allLines = content.split("\n");

	const startLine = Math.max(1, line - context);
	const endLine = Math.min(allLines.length, line + context);

	const lines: Array<{ content: string; num: number }> = [];
	for (let index = startLine; index <= endLine; index++) {
		const lineContent = allLines[index - 1];
		assert(lineContent !== undefined);
		lines.push({ content: lineContent, num: index });
	}

	const failureLineContent = allLines[line - 1];
	const computedColumn = column ?? findExpectationColumn(failureLineContent);

	return {
		column: computedColumn,
		failureLine: line,
		lines,
	};
}

function toDataModelPath(testFilePath: string): string {
	return testFilePath.replace(LEADING_SLASH, "").replaceAll("/", ".");
}

function collectLocation({
	frame,
	locations,
	mapped: { luauPath, source },
}: {
	frame: StackFrame;
	locations: Array<MappedLocation>;
	mapped: MappedFrame;
}): void {
	if (source === undefined) {
		if (locations.length === 0) {
			locations.push({ luauLine: frame.line, luauPath });
		}

		return;
	}

	locations.push({
		luauLine: frame.line,
		luauPath,
		sourceContent: source.sourceContent,
		tsColumn: source.column,
		tsLine: source.line,
		tsPath: source.path,
	});
}

function rewriteFrames(
	message: string,
	mapFrame: (frame: StackFrame) => MappedFrame | undefined,
): MappedFailure {
	const locations: Array<MappedLocation> = [];
	let mappedMessage = message;

	for (const frame of parseStack(message).frames) {
		const mapped = mapFrame(frame);
		if (mapped === undefined) {
			continue;
		}

		const original = `[string "${frame.dataModelPath}"]:${frame.line}`;
		const replacement =
			mapped.source === undefined
				? `${mapped.luauPath}:${frame.line}`
				: `${mapped.source.path}:${mapped.source.line}`;

		// A function, so `$` in a path is not read as a replacement pattern.
		mappedMessage = mappedMessage.replace(original, () => replacement);

		collectLocation({ frame, locations, mapped });
	}

	return { locations, message: mappedMessage };
}

function chainFailures(mappers: ReadonlyArray<SourceMapper>, message: string): MappedFailure {
	let mappedMessage = message;
	const locations: Array<MappedLocation> = [];
	for (const mapper of mappers) {
		const partial = mapper.mapFailureWithLocations(mappedMessage);
		mappedMessage = partial.message;
		locations.push(...partial.locations);
	}

	return { locations, message: mappedMessage };
}

function findOwningMapper(
	mappers: ReadonlyArray<SourceMapper>,
	testFilePath: string,
): SourceMapper | undefined {
	return mappers.find((mapper) => mapper.resolveTestFilePath(testFilePath) !== undefined);
}
