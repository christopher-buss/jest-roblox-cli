import type { SourceMapper } from "../source-mapper/index.ts";
import type { BailSummary } from "../types/bail-summary-types.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import {
	dropDriveLetter,
	normalizeWindowsPath,
	relativeToRoot,
	toPosixRoot,
} from "../utils/normalize-windows-path.ts";

export interface DisplayPathOptions {
	rootDir: string;
	sourceMapper?: SourceMapper | undefined;
}

/**
 * What a Partial Run selected its tests for: the files changed since a ref,
 * or the related source files, relative to the run root.
 */
export type PartialRunCause =
	| {
			/** Marks a `--changed [since]` run. */
			kind: "changed";
			/** Git ref the changed files are read against. */
			since: string;
	  }
	| {
			/** Related source files, relative to the run root. */
			files: ReadonlyArray<string>;
			/** Marks a `related <files...>` run. */
			kind: "related";
	  };

/**
 * How many test files a Partial Run selected, and what it selected them for.
 */
export interface AffectedSummary {
	/** Test files the run selected. */
	affected: number;
	/** What the selection is for. */
	cause: PartialRunCause;
	/** Test files a full run would have run. */
	total: number;
}

/**
 * Options every formatter reads.
 */
export interface FormatOptions {
	/**
	 * Partial Run only: how many test files it selected out of the total.
	 */
	affected?: AffectedSummary | undefined;
	/**
	 * Workspace `--bail` only: how far the run got before a failing package
	 * stopped it. Absent on a run that reached every package.
	 */
	bail?: BailSummary | undefined;
	/**
	 * Announce coverage collection in the header.
	 */
	collectCoverage?: boolean | undefined;
	/**
	 * Emit ANSI color.
	 */
	color: boolean;
	/**
	 * Omit files with no failing test and no execution error.
	 */
	failuresOnly?: boolean | undefined;
	/**
	 * Path of the written Roblox game log, named in the footer.
	 */
	gameOutput?: string | undefined;
	/**
	 * Path of the written full Jest output, named in the footer.
	 */
	outputFile?: string | undefined;
	/**
	 * Directory that displayed paths are relative to.
	 */
	rootDir: string;
	/**
	 * Show the Luau source beside mapped TypeScript in failure snippets.
	 */
	showLuau?: boolean | undefined;
	/**
	 * Milliseconds above which a duration is styled as slow.
	 */
	slowTestThreshold?: number | undefined;
	/**
	 * Snapshots that failed to write, reported in the summary.
	 */
	snapshotWriteFailures?: number | undefined;
	/**
	 * Maps Luau paths and locations back to TypeScript source.
	 */
	sourceMapper?: SourceMapper | undefined;
	/**
	 * Type errors found, reported in the summary.
	 */
	typeErrors?: number | undefined;
	/**
	 * List each passing test under its file.
	 */
	verbose: boolean;
	/**
	 * CLI version shown in the header.
	 */
	version: string;
}

export interface FormatterProjectEntry {
	displayColor?: string | undefined;
	displayName: string;
	gameOutput?: string | undefined;
	result: JestResult;
	rootDir?: string | undefined;
}

export interface FailureContext {
	currentIndex: number;
	totalFailures: number;
}

export function makeRelative(filePath: string, rootDirectory: string): string {
	const root = toPosixRoot(dropDriveLetter(normalizeWindowsPath(rootDirectory)));

	return relativeToRoot(root, dropDriveLetter(normalizeWindowsPath(filePath))) ?? filePath;
}

export function resolveDisplayPath(
	testFilePath: string,
	{ rootDir, sourceMapper }: DisplayPathOptions,
): string {
	return makeRelative(sourceMapper?.resolveDisplayPath(testFilePath) ?? testFilePath, rootDir);
}

export function withPackageRoot<T extends { rootDir: string }>(
	options: T,
	packageRoot: string | undefined,
): T {
	return packageRoot === undefined ? options : { ...options, rootDir: packageRoot };
}
