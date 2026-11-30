import type { CoverageMap } from "../coverage-data/coverage-map.ts";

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

export interface PendingStatement {
	end: MappedPosition;
	hitCount: number;
	start: MappedPosition;
}

export type FileStatements = Map<number, Array<PendingStatement>>;

export interface PendingFunction {
	name: string;
	hitCount: number;
	loc: MappedSpan;
}

export interface PendingBranch {
	armHitCounts: Array<number>;
	loc: MappedSpan;
	locations: Array<MappedSpan>;
	type: string;
}

export interface PendingCoverage {
	branches: Map<string, Array<PendingBranch>>;
	functions: Map<string, Array<PendingFunction>>;
	statements: Map<string, FileStatements>;
}

export interface FileResources {
	coverageMap: CoverageMap;
	resolvePosition: PositionResolver | undefined;
	sourceKey: string;
	sourceMapDirectory: string;
}

export interface SourceMapped {
	coverageMap: CoverageMap;
	resolvePosition: PositionResolver;
	sourceMapDirectory: string;
}

/** A position in a source file. */
interface MappedPosition {
	/** Column of the position. */
	column: number;
	/** Line of the position. */
	line: number;
}

/** A range in a source file. */
interface MappedSpan {
	/** Where the range ends. */
	end: MappedPosition;
	/** Where the range starts. */
	start: MappedPosition;
}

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
