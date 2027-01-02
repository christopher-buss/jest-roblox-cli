import { MissingGapRecordError } from "../errors/infrastructure-failure.ts";
import { JEST_FEATURE_PROBES } from "../protocol/runner/runner.ts";
import type { JestResult, TestCaseResult, TestFileResult } from "../types/jest-result-types.ts";

/** How often a run raised `NotEmulated` for each member, by `Class.Member`. */
export type GapTally = Record<string, number>;

/** Every attribution a run set with its gaps, keyed by DataModel path. */
export interface GapRecord {
	/** Gaps raised inside each attributed test file or test. */
	attributed: Array<AttributedGaps>;
	/** Gaps raised outside every test file. */
	unattributed: GapTally;
}

export interface BlockedEntry {
	file: TestFileResult;
	gaps: GapTally;
	test?: TestCaseResult;
}

/** The gaps of one test, or of one test file outside its tests. */
type AttributedGaps =
	| {
			/** DataModel path of the test file. */
			file: string;
			/** Gaps raised inside the attribution. */
			gaps: GapTally;
			/** Host time the attribution spent, in milliseconds. */
			hostMs?: number;
			/** 1-based position of the test in its file. */
			position: number;
			/** Full name of the test. */
			test: string;
	  }
	| {
			/** DataModel path of the test file. */
			file: string;
			/** Gaps raised inside the attribution. */
			gaps: GapTally;
			/** Host time the attribution spent, in milliseconds. */
			hostMs?: number;
			/** Absent: the gaps belong to the file. */
			position?: undefined;
			/** Absent: the gaps belong to the file. */
			test?: undefined;
	  };

interface TestGaps {
	name: string;
	gaps: GapTally;
}

interface FileGaps {
	gaps: GapTally;
	tests: Map<number, TestGaps>;
}

const RAN: ReadonlySet<TestCaseResult["status"]> = new Set(["failed", "passed"]);

export function listBlocked(result: JestResult): Array<BlockedEntry> {
	return result.testResults.flatMap((file) => {
		const fileGaps = file.gaps ?? {};
		if (file.testResults.length === 0) {
			return hasGaps(fileGaps) ? [{ file, gaps: fileGaps }] : [];
		}

		return file.testResults
			.map((test) => {
				return { file, gaps: addGaps({ ...fileGaps }, test.gaps ?? {}), test };
			})
			.filter((entry) => hasGaps(entry.gaps));
	});
}

/**
 * Removes the raises that Jest Roblox's runtime makes when it loads, so its
 * feature probes block no test.
 *
 * @param unattributed - Gaps a run raised outside every test file.
 * @returns A new tally without the raises of each feature probe.
 */
export function withoutJestFeatureProbes(unattributed: GapTally): GapTally {
	return Object.fromEntries(
		Object.entries(unattributed)
			.map(([member, count]) => [member, count - (JEST_FEATURE_PROBES[member] ?? 0)] as const)
			.filter(([, count]) => count > 0),
	);
}

export function applyGapRecord(result: JestResult, record: GapRecord): void {
	const byFile = groupByFile(record);
	const isAttributed = record.attributed.length > 0;
	for (const file of result.testResults) {
		const reported = byFile.get(file.testFilePath);
		byFile.delete(file.testFilePath);
		file.gaps = addGaps(withoutJestFeatureProbes(record.unattributed), reported?.gaps ?? {});
		applyTestGaps(file, {
			mayLackTests: reported === undefined ? !isAttributed : reported.tests.size === 0,
			reported: reported?.tests ?? new Map(),
		});
	}

	const [lostFile] = byFile.keys();
	if (lostFile !== undefined) {
		throw new MissingGapRecordError(`The run reported ${lostFile}, but has no result for it`);
	}

	failWhenBlocked(result);
}

export function applyFailureGaps(result: JestResult, record: GapRecord): void {
	const gaps = withoutJestFeatureProbes(record.unattributed);
	for (const entry of record.attributed) {
		addGaps(gaps, entry.gaps);
	}

	setFileGaps(result, gaps);
}

function addGaps(into: GapTally, from: GapTally): GapTally {
	for (const [member, count] of Object.entries(from)) {
		into[member] = (into[member] ?? 0) + count;
	}

	return into;
}

function hasGaps(gaps: GapTally): boolean {
	return Object.keys(gaps).length > 0;
}

function groupByFile(record: GapRecord): Map<string, FileGaps> {
	const byFile = new Map<string, FileGaps>();
	for (const entry of record.attributed) {
		let file = byFile.get(entry.file);
		if (file === undefined) {
			file = { gaps: {}, tests: new Map() };
			byFile.set(entry.file, file);
		}

		if (entry.test === undefined) {
			addGaps(file.gaps, entry.gaps);
		} else {
			const gaps = file.tests.get(entry.position)?.gaps ?? {};
			file.tests.set(entry.position, { name: entry.test, gaps: addGaps(gaps, entry.gaps) });
		}
	}

	return byFile;
}

function applyTestGaps(
	file: TestFileResult,
	{ mayLackTests, reported }: { mayLackTests: boolean; reported: Map<number, TestGaps> },
): void {
	for (const [index, test] of file.testResults.entries()) {
		const position = index + 1;
		const entry = reported.get(position);
		reported.delete(position);
		if (entry !== undefined && entry.name !== test.fullName) {
			throw new MissingGapRecordError(
				`The run reported "${entry.name}" as test ${String(position)} of ${file.testFilePath}, but the result there is "${test.fullName}"`,
			);
		}

		if (entry === undefined && !mayLackTests && RAN.has(test.status)) {
			throw new MissingGapRecordError(
				`The run has no gap record for "${test.fullName}" in ${file.testFilePath}`,
			);
		}

		test.gaps = entry?.gaps ?? {};
	}

	const [lost] = reported.values();
	if (lost !== undefined) {
		throw new MissingGapRecordError(
			`The run reported "${lost.name}" in ${file.testFilePath}, but has no result for it`,
		);
	}
}

function failWhenBlocked(result: JestResult): void {
	if (listBlocked(result).length > 0) {
		result.success = false;
	}
}

function setFileGaps(result: JestResult, gaps: GapTally): void {
	for (const file of result.testResults) {
		file.gaps = { ...gaps };
	}
}
