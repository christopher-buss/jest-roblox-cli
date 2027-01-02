import type { Utf16Column } from "@isentinel/luau-ast/ast";

import { type } from "arktype";

import { atomicWrite } from "../file-system/atomic-write.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { readUnlessMissing } from "./manifest/parse.ts";

/** A span in the source, with UTF-16 columns. */
export interface SourceLocation {
	/** Where the span ends. */
	end: {
		/** UTF-16 column of the end. */
		column: Utf16Column;
		/** Line of the end. */
		line: number;
	};
	/** Where the span starts. */
	start: {
		/** UTF-16 column of the start. */
		column: Utf16Column;
		/** Line of the start. */
		line: number;
	};
}

/**
 * A span in authored TypeScript, with 1-based lines and 0-based UTF-16
 * columns, as Istanbul reports them.
 */
export interface AuthoredLocation {
	/** Where the span ends. */
	end: {
		/** 0-based UTF-16 column of the end. */
		column: number;
		/** 1-based line of the end. */
		line: number;
	};
	/** Where the span starts. */
	start: {
		/** 0-based UTF-16 column of the start. */
		column: number;
		/** 1-based line of the start. */
		line: number;
	};
}

/**
 * The TypeScript statements, functions and decisions a generated file's `s`,
 * `f` and `b` counters stand for, keyed by counter index.
 */
export interface AuthoredItems {
	/** Kind, construct and arm locations of each authored decision. */
	branches: Record<
		string,
		{
			/** TypeScript node type, for example `IfStatement`. */
			construct: string;
			/** Span of the decision in the source. */
			location: AuthoredLocation;
			/** Span of each counted arm, in arm order. */
			locations: Array<AuthoredLocation>;
			/** Branch type, for example `if` or `nullish`. */
			type: string;
		}
	>;
	/** Location and name of each authored function. */
	functions: Record<
		string,
		{
			/** Span of the function in the source. */
			location: AuthoredLocation;
			/** Function name, or `(anonymous)`. */
			name: string;
		}
	>;
	/** Location and construct of each authored statement. */
	statements: Record<
		string,
		{
			/** TypeScript node type, for example `ReturnStatement`. */
			construct: string;
			/** Span of the statement in the source. */
			location: AuthoredLocation;
		}
	>;
}

/** Istanbul-shaped locations of one file, keyed by counter index. */
export interface CoverageMap {
	/**
	 * Authored items of a generated file. When present, `statementMap` and
	 * `functionMap` give the Luau spans those items run as.
	 */
	authored?: AuthoredItems;
	/** Arm locations and branch type of each branch. */
	branchMap?: Record<
		string,
		{
			/** Span of each arm, in arm order. */
			locations: Array<SourceLocation>;
			/** Istanbul branch type. */
			type: string;
		}
	>;
	/** Span and name of each function. */
	functionMap?: Record<
		string,
		{
			/** Span of the function. */
			location: SourceLocation;
			/** Function name, or `(anonymous)`. */
			name: string;
		}
	>;
	/** Span of each statement. */
	statementMap: Record<string, SourceLocation>;
}

export type ReadCoverageMapResult =
	| {
			kind: "invalid";
	  }
	| {
			kind: "missing";
	  }
	| {
			kind: "ok";
			map: CoverageMap;
	  };

const positionSchema = type({ column: "number", line: "number" });
const spanSchema = type({ end: positionSchema, start: positionSchema });
const functionEntrySchema = type({ name: "string", location: spanSchema });
const branchEntrySchema = type({ locations: spanSchema.array(), type: "string" });

const authoredSchema = type({
	branches: type({
		"[string]": {
			construct: "string",
			location: spanSchema,
			locations: spanSchema.array(),
			type: "string",
		},
	}),
	functions: type({ "[string]": functionEntrySchema }),
	statements: type({ "[string]": { construct: "string", location: spanSchema } }),
});

const coverageMapSchema = type({
	"authored?": authoredSchema,
	"branchMap?": type({ "[string]": branchEntrySchema }),
	"functionMap?": type({ "[string]": functionEntrySchema }),
	"statementMap": type({ "[string]": spanSchema }),
}).as<CoverageMap>();

export function writeCoverageMap({
	filePath,
	fileSystem,
	map,
}: {
	filePath: string;
	fileSystem: FileSystem;
	map: CoverageMap;
}): void {
	atomicWrite({
		contents: JSON.stringify(map, undefined, "\t"),
		fileSystem,
		sweepStrays: false,
		targetPath: filePath,
	});
}

export function readCoverageMap(filePath: string, fileSystem: FileSystem): ReadCoverageMapResult {
	const contents = readUnlessMissing(filePath, fileSystem);
	if (contents === undefined) {
		return { kind: "missing" };
	}

	let parsed: JSONValue;
	try {
		parsed = JSON.parse(contents);
	} catch {
		return { kind: "invalid" };
	}

	const validated = coverageMapSchema(parsed);
	if (validated instanceof type.errors) {
		return { kind: "invalid" };
	}

	return { kind: "ok", map: validated };
}
