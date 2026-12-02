import assert from "node:assert/strict";

import type { MappedLocation, SourceMapper } from "../../source-mapper/index.ts";
import { formatBannerBar } from "../../terminal/banner.ts";
import type { Styles } from "../../terminal/palette.ts";
import { getTerminalWidth } from "../../terminal/width.ts";
import { execErrorTitle, hasExecError } from "../../types/exec-error-file.ts";
import type { ExecErrorTestFileResult, JestResult } from "../../types/jest-result-types.ts";
import {
	cleanExecErrorMessage,
	getExecErrorHint,
	type ParsedError,
	parseErrorMessage,
} from "./message.ts";

const SOURCE_LOCATION = /([^\s:]{1,512}\.(?:tsx?|luau?)):(\d+)(?::(\d+))?/;

export interface SummaryCounts {
	failed: number;
	passed: number;
	skipped: number;
}

export interface FailureLocation {
	column?: number | undefined;
	line: number;
	path: string;
}

export interface LocatedFailure {
	locations: Array<MappedLocation>;
	message: string;
	parsed: ParsedError;
	primary: FailureLocation | undefined;
}

export type FailureDetail =
	| { diff: string; kind: "snapshot" }
	| { expected: string; kind: "values"; received: string }
	| { kind: "message" };

export type SnippetSource =
	| { kind: "mapped"; location: MappedLocation }
	| { kind: "message"; location: FailureLocation };

export interface ExecErrorBlock {
	badge: "FAIL" | "TIMEOUT";
	hint: string | undefined;
	message: string;
	title: string;
}

export interface LogHintSources {
	gameOutput?: string | undefined;
	outputFile?: string | undefined;
}

export function countFileBuckets(result: JestResult): SummaryCounts {
	let failed = 0;
	let skipped = 0;

	for (const file of result.testResults) {
		if (file.numFailingTests > 0 || hasExecError(file)) {
			failed++;
		} else if (file.numPassingTests === 0 && file.numPendingTests > 0) {
			skipped++;
		}
	}

	return { failed, passed: result.testResults.length - failed - skipped, skipped };
}

export function locateFailure(
	originalMessage: string,
	sourceMapper: SourceMapper | undefined,
): LocatedFailure {
	const mapper = originalMessage === "" ? undefined : sourceMapper;
	const { locations, message } = mapper?.mapFailureWithLocations(originalMessage) ?? {
		locations: [],
		message: originalMessage,
	};

	return {
		locations,
		message,
		parsed: parseErrorMessage(originalMessage),
		primary: primaryLocation(locations[0]) ?? parseSourceLocation(message),
	};
}

export function failureDetail(parsed: ParsedError): FailureDetail {
	if (parsed.snapshotDiff !== undefined) {
		return { diff: parsed.snapshotDiff, kind: "snapshot" };
	}

	if (parsed.expected !== undefined && parsed.received !== undefined) {
		return { expected: parsed.expected, kind: "values", received: parsed.received };
	}

	return { kind: "message" };
}

export function snippetSources(failure: LocatedFailure): Array<SnippetSource> {
	if (failure.locations.length > 0) {
		return failure.locations.map((location) => ({ kind: "mapped", location }));
	}

	return failure.primary !== undefined ? [{ kind: "message", location: failure.primary }] : [];
}

export function describeExecError(file: ExecErrorTestFileResult): ExecErrorBlock {
	const message = cleanExecErrorMessage(file.failureMessage);
	return {
		badge: file.timedOut === true ? "TIMEOUT" : "FAIL",
		hint: getExecErrorHint(message),
		message,
		title: execErrorTitle(file),
	};
}

export function formatFailedTestsHeader(
	failCount: number,
	{ rule, styles }: { rule?: number; styles: Styles },
): string {
	const title = `Failed Tests ${failCount}`;
	return formatBannerBar({
		level: "error",
		styles,
		termWidth: rule === undefined ? getTerminalWidth() : title.length + 2 + rule * 2,
		title,
	});
}

export function formatLogHintLines(sources: LogHintSources): Array<string> {
	const lines: Array<string> = [];

	if (sources.outputFile !== undefined) {
		lines.push(`View ${sources.outputFile} for full Jest output`);
	}

	if (sources.gameOutput !== undefined) {
		lines.push(`View ${sources.gameOutput} for Roblox game logs`);
	}

	return lines;
}

function parseSourceLocation(message: string): FailureLocation | undefined {
	const match = SOURCE_LOCATION.exec(message);
	if (match === null) {
		return undefined;
	}

	const [, filePath, lineString, columnString] = match;
	assert(filePath !== undefined);
	assert(lineString !== undefined);

	return {
		column: columnString !== undefined ? Number.parseInt(columnString, 10) : undefined,
		line: Number.parseInt(lineString, 10),
		path: filePath,
	};
}

function primaryLocation(location: MappedLocation | undefined): FailureLocation | undefined {
	if (location === undefined) {
		return undefined;
	}

	if (location.tsPath !== undefined && location.tsLine !== undefined) {
		return { column: location.tsColumn, line: location.tsLine, path: location.tsPath };
	}

	return { line: location.luauLine, path: location.luauPath };
}
