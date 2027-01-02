import { fromAny } from "@total-typescript/shoehorn";

import { stripVTControlCharacters } from "node:util";
import { it as baseIt, describe } from "vitest";

import {
	EXEC_ERROR_RESULT,
	MIXED_WITH_EXEC_ERROR_RESULT,
	TIMED_OUT_RESULT,
} from "#test/helpers/unit/format/error-results.ts";
import { createPlainStyles } from "#test/helpers/unit/format/plain-styles.ts";
import {
	EMPTY_FILE_RESULT,
	MIXED_RESULT,
	PASSING_RESULT,
} from "#test/helpers/unit/format/results.ts";
import { createTaggedStyles } from "#test/helpers/unit/format/tagged-styles.ts";
import {
	TIMING,
	TIMING_COVERAGE,
	TIMING_NO_UPLOAD,
	TIMING_STAGING,
} from "#test/helpers/unit/format/timing.ts";
import { warmUp } from "#test/helpers/unit/warm-up.ts";
import type { JestResult, SnapshotSummary, TestFileResult } from "../../types/jest-result-types.ts";
import type { TimingResult } from "../../types/timing-types.ts";
import type { FormatOptions } from "../shared.ts";
import {
	formatAffectedLine,
	formatBailLine,
	formatLogHints,
	formatRunHeader,
	formatTestSummary,
	formatTypeErrorsLine,
} from "./summary.ts";

function makeFile(overrides: Partial<TestFileResult>): TestFileResult {
	return {
		numFailingTests: 0,
		numPassingTests: 0,
		numPendingTests: 0,
		testFilePath: "example.spec.ts",
		testResults: [],
		...overrides,
	};
}

const defaultOptions = {
	color: true,
	rootDir: "/project",
	verbose: false,
	version: "1.0.0",
} satisfies FormatOptions;

function createTiming(totalMs: number): TimingResult {
	return {
		executionMs: 100,
		startTime: Date.now(),
		testsMs: 50,
		totalMs,
		uploadMs: 50,
	};
}

function summarizeSnapshot(snapshot: SnapshotSummary): string {
	const result = {
		numFailedTests: 0,
		numPassedTests: 1,
		numPendingTests: 0,
		numTotalTests: 1,
		snapshot,
		startTime: 0,
		success: true,
		testResults: [makeFile({ numPassingTests: 1, testFilePath: "test.spec.ts" })],
	} satisfies JestResult;

	return formatTestSummary({ result, styles: createPlainStyles(), timing: createTiming(1000) });
}

const it = baseIt.extend(
	"warm",
	{ auto: true, scope: "file" },
	warmUp(() => {
		formatTestSummary({
			bail: { notRun: 2, ran: 1 },
			result: MIXED_RESULT,
			snapshotWriteFailures: 2,
			styles: createTaggedStyles(),
			timing: { ...TIMING, startTime: Date.UTC(2025, 0, 2, 13, 4, 5) },
			typeErrors: 1,
		});
	}),
);

describe("summary", () => {
	describe(formatLogHints, () => {
		it("should join every applicable hint in a stable order", ({ expect }) => {
			expect.assertions(1);

			const snapshot = {
				added: 0,
				matched: 0,
				total: 1,
				unmatched: 1,
				updated: 0,
			} satisfies SnapshotSummary;

			expect(
				formatLogHints({
					options: {
						color: false,
						gameOutput: "game.log",
						outputFile: "jest.log",
						rootDir: "/repo",
						verbose: false,
						version: "1.0.0",
					},
					snapshot,
					styles: createTaggedStyles(),
				}),
			).toBe(
				[
					"<dim>  Inspect your code changes or rerun with `-u` to update snapshots.</dim>",
					"<dim>  View jest.log for full Jest output</dim>",
					"<dim>  View game.log for Roblox game logs</dim>",
				].join("\n"),
			);
		});

		it("should omit the snapshot hint when no snapshots failed", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatLogHints({
					options: { color: false, rootDir: "/repo", verbose: false, version: "1.0.0" },
					snapshot: { added: 0, matched: 1, total: 1, unmatched: 0, updated: 0 },
					styles: createTaggedStyles(),
				}),
			).toBe("");
		});
	});

	describe(formatTestSummary, () => {
		it("should render exact snapshot, file, test, bail, and timing semantics", ({ expect }) => {
			expect.assertions(1);

			const result: JestResult = fromAny({
				numFailedTests: 1,
				numPassedTests: 2,
				numPendingTests: 3,
				numTotalTests: 6,
				snapshot: {
					added: 1,
					matched: 2,
					total: 6,
					unchecked: 1,
					unmatched: 1,
					updated: 1,
				},
				testResults: [
					makeFile({ numFailingTests: 1, testResults: [fromAny({ status: "failed" })] }),
					makeFile({ failureMessage: "boom" }),
					makeFile({ numPendingTests: 1 }),
					makeFile({ numPassingTests: 1, testResults: [fromAny({ status: "passed" })] }),
				],
			});
			const timing = {
				coverageMs: 50,
				executionMs: 500,
				setupMs: 100,
				startTime: Date.UTC(2025, 0, 2, 13, 4, 5),
				testsMs: 300,
				totalMs: 1000,
				uploadMs: 200,
			} satisfies TimingResult;

			expect(
				formatTestSummary({
					bail: { notRun: 2, ran: 1 },
					result,
					snapshotWriteFailures: 2,
					styles: createTaggedStyles(),
					timing,
					typeErrors: 1,
				}),
			).toMatchSnapshot();
		});

		it("should format all passing tests", ({ expect }) => {
			expect.assertions(4);

			const result: JestResult = {
				numFailedTests: 0,
				numPassedTests: 5,
				numPendingTests: 0,
				numTotalTests: 5,
				startTime: 0,
				success: true,
				testResults: [
					{
						numFailingTests: 0,
						numPassingTests: 5,
						numPendingTests: 0,
						testFilePath: "test.spec.ts",
						testResults: [],
					},
				],
			};

			const summary = formatTestSummary({
				result,
				styles: createPlainStyles(),
				timing: createTiming(2500),
			});

			expect(summary).toContain("Test Files");
			expect(summary).toContain("5 passed");
			expect(summary).toContain("(5)");
			expect(summary).toContain("2500ms");
		});

		it("should format mixed results", ({ expect }) => {
			expect.assertions(5);

			const result: JestResult = {
				numFailedTests: 2,
				numPassedTests: 7,
				numPendingTests: 1,
				numTotalTests: 10,
				startTime: 0,
				success: false,
				testResults: [
					{
						numFailingTests: 0,
						numPassingTests: 5,
						numPendingTests: 0,
						testFilePath: "pass.spec.ts",
						testResults: [],
					},
					{
						numFailingTests: 2,
						numPassingTests: 2,
						numPendingTests: 1,
						testFilePath: "fail.spec.ts",
						testResults: [],
					},
				],
			};

			const summary = formatTestSummary({
				result,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});

			expect(summary).toContain("Test Files");
			expect(summary).toContain("7 passed");
			expect(summary).toContain("2 failed");
			expect(summary).toContain("1 skipped");
			expect(summary).toContain("(10)");
		});

		it("should order buckets failed-first like vitest", ({ expect }) => {
			expect.assertions(2);

			const summary = stripVTControlCharacters(
				formatTestSummary({
					result: MIXED_RESULT,
					styles: createPlainStyles(),
					timing: createTiming(1000),
				}),
			);

			expect(summary).toContain(" Test Files  1 failed | 1 passed (2)");
			expect(summary).toContain("      Tests  1 failed | 4 passed | 1 skipped (6)");
		});

		it("should count a file that collected no tests as passed", ({ expect }) => {
			expect.assertions(2);

			const summary = stripVTControlCharacters(
				formatTestSummary({
					result: EMPTY_FILE_RESULT,
					styles: createPlainStyles(),
					timing: createTiming(1000),
				}),
			);

			expect(summary).toContain(" Test Files  2 passed (2)");
			expect(summary).not.toContain("skipped");
		});

		it("should hide snapshots line when no snapshot data", ({ expect }) => {
			expect.assertions(1);

			const result: JestResult = {
				numFailedTests: 0,
				numPassedTests: 1,
				numPendingTests: 0,
				numTotalTests: 1,
				startTime: 0,
				success: true,
				testResults: [
					{
						numFailingTests: 0,
						numPassingTests: 1,
						numPendingTests: 0,
						testFilePath: "test.spec.ts",
						testResults: [],
					},
				],
			};

			const summary = formatTestSummary({
				result,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});

			expect(summary).not.toContain("Snapshots");
		});

		it("should hide snapshots line when no snapshot activity (all zeros)", ({ expect }) => {
			expect.assertions(1);

			const summary = summarizeSnapshot({
				added: 0,
				matched: 0,
				total: 0,
				unmatched: 0,
				updated: 0,
			});

			expect(summary).not.toContain("Snapshots");
		});

		it("should show snapshots line when all snapshots pass", ({ expect }) => {
			expect.assertions(3);

			const summary = summarizeSnapshot({
				added: 0,
				matched: 3,
				total: 3,
				unmatched: 0,
				updated: 0,
			});

			expect(summary).toContain("Snapshots");
			expect(summary).toContain("3 passed");
			expect(summary).toContain("(3)");
		});

		it("should show snapshots line above test files when snapshots fail", ({ expect }) => {
			expect.assertions(4);

			const result: JestResult = {
				numFailedTests: 1,
				numPassedTests: 0,
				numPendingTests: 0,
				numTotalTests: 1,
				snapshot: { added: 0, matched: 1, total: 2, unmatched: 1, updated: 0 },
				startTime: 0,
				success: false,
				testResults: [
					{
						numFailingTests: 1,
						numPassingTests: 0,
						numPendingTests: 0,
						testFilePath: "test.spec.ts",
						testResults: [],
					},
				],
			};

			const summary = formatTestSummary({
				result,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});

			expect(summary).toContain("Snapshots");
			expect(summary).toMatch(/Snapshots.*1 failed/);
			expect(summary).toMatch(/Snapshots.*1 passed/);
			expect(summary.indexOf("Snapshots")).toBeLessThan(summary.indexOf("Test Files"));
		});

		it("should show written count when snapshots are added", ({ expect }) => {
			expect.assertions(2);

			const summary = summarizeSnapshot({
				added: 1,
				matched: 2,
				total: 3,
				unmatched: 0,
				updated: 0,
			});

			expect(summary).toMatch(/Snapshots.*1 written/);
			expect(summary).toMatch(/Snapshots.*2 passed/);
		});

		it("should show updated count when snapshots are updated", ({ expect }) => {
			expect.assertions(2);

			const summary = summarizeSnapshot({
				added: 0,
				matched: 1,
				total: 3,
				unmatched: 0,
				updated: 2,
			});

			expect(summary).toMatch(/Snapshots.*2 updated/);
			expect(summary).toMatch(/Snapshots.*1 passed/);
		});

		it("should report unchecked snapshot keys as the obsolete count", ({ expect }) => {
			expect.assertions(1);

			const summary = summarizeSnapshot({
				added: 0,
				matched: 1,
				total: 1,
				unchecked: 2,
				unmatched: 0,
				updated: 0,
			});

			expect(summary).toMatch(/Snapshots.*2 obsolete/);
		});

		it("should not treat filesRemoved as obsolete (different unit)", ({ expect }) => {
			expect.assertions(2);

			const summary = summarizeSnapshot({
				added: 0,
				filesRemoved: 2,
				matched: 0,
				total: 0,
				unchecked: 0,
				unmatched: 0,
				updated: 0,
			});

			expect(summary).not.toMatch(/Snapshots.*obsolete/);
			expect(summary).not.toContain("  Snapshots");
		});

		it("should show obsolete count even when total is zero", ({ expect }) => {
			expect.assertions(3);

			const summary = summarizeSnapshot({
				added: 0,
				matched: 0,
				total: 0,
				unchecked: 2,
				unmatched: 0,
				updated: 0,
			});

			expect(summary).toContain("Snapshots");
			expect(summary).toMatch(/Snapshots.*2 obsolete/);
			expect(summary).not.toMatch(/Snapshots.*passed/);
		});

		it("should render Snapshot Write line when persistence failures occur", ({ expect }) => {
			expect.assertions(2);

			const result: JestResult = {
				numFailedTests: 0,
				numPassedTests: 1,
				numPendingTests: 0,
				numTotalTests: 1,
				snapshot: { added: 2, matched: 1, total: 3, unmatched: 0, updated: 0 },
				startTime: 0,
				success: true,
				testResults: [
					{
						numFailingTests: 0,
						numPassingTests: 1,
						numPendingTests: 0,
						testFilePath: "test.spec.ts",
						testResults: [],
					},
				],
			};

			const summary = formatTestSummary({
				result,
				snapshotWriteFailures: 1,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});
			const writeLine = summary.split("\n").find((line) => line.includes("Snapshot Write"));

			expect(writeLine).toMatch(/1 failed/);
			expect(summary.indexOf("Snapshot Write")).toBeLessThan(
				summary.lastIndexOf("Snapshots"),
			);
		});

		it("should order snapshot parts as failed, obsolete, updated, written, passed", ({
			expect,
		}) => {
			expect.assertions(1);

			const result: JestResult = {
				numFailedTests: 1,
				numPassedTests: 1,
				numPendingTests: 0,
				numTotalTests: 2,
				snapshot: {
					added: 1,
					matched: 2,
					total: 6,
					unchecked: 1,
					unmatched: 1,
					updated: 2,
				},
				startTime: 0,
				success: false,
				testResults: [
					{
						numFailingTests: 1,
						numPassingTests: 1,
						numPendingTests: 0,
						testFilePath: "test.spec.ts",
						testResults: [],
					},
				],
			};

			const summary = formatTestSummary({
				result,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});
			const snapshotLine = summary.split("\n").find((line) => line.includes("Snapshots"));

			expect(snapshotLine).toMatch(
				/1 failed.*1 obsolete.*2 updated.*1 written.*2 passed.*\(6\)/,
			);
		});

		it("should format test files count with pipe separator", ({ expect }) => {
			expect.assertions(3);

			const result: JestResult = {
				numFailedTests: 1,
				numPassedTests: 3,
				numPendingTests: 0,
				numTotalTests: 4,
				startTime: 0,
				success: false,
				testResults: [
					{
						numFailingTests: 0,
						numPassingTests: 2,
						numPendingTests: 0,
						testFilePath: "pass.spec.ts",
						testResults: [],
					},
					{
						numFailingTests: 1,
						numPassingTests: 1,
						numPendingTests: 0,
						testFilePath: "fail.spec.ts",
						testResults: [],
					},
				],
			};

			const summary = formatTestSummary({
				result,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});

			expect(summary).toContain("Test Files");
			expect(summary).toMatch(/1 failed.*\|.*1 passed/);
			expect(summary).toContain("Tests");
		});
	});

	describe(formatRunHeader, () => {
		it("should show the version and root directory", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatRunHeader({ rootDir: "/repo", version: "1.0.0" }, createTaggedStyles()),
			).toBe(
				"\n<runBadge> RUN </runBadge> <location>v1.0.0</location> <lineNumber>/repo</lineNumber>\n",
			);
		});

		it("should add the coverage subtitle when coverage is collected", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatRunHeader(
					{ collectCoverage: true, rootDir: "/repo", version: "1.0.0" },
					createPlainStyles(),
				),
			).toBe("\n RUN  v1.0.0 /repo\n      Coverage enabled with istanbul\n");
		});

		it("should include coverage subtitle when collectCoverage is true", ({ expect }) => {
			expect.assertions(2);

			const header = formatRunHeader(
				{ ...defaultOptions, collectCoverage: true },
				createPlainStyles(),
			);

			expect(header).toContain("Coverage enabled with");
			expect(header).toContain("istanbul");
		});

		it("should not include coverage subtitle when collectCoverage is false", ({ expect }) => {
			expect.assertions(1);

			const header = formatRunHeader(
				{ ...defaultOptions, collectCoverage: false },
				createPlainStyles(),
			);

			expect(header).not.toContain("Coverage enabled");
		});

		it("should not include coverage subtitle when collectCoverage is omitted", ({ expect }) => {
			expect.assertions(1);

			const header = formatRunHeader({ ...defaultOptions }, createPlainStyles());

			expect(header).not.toContain("Coverage enabled");
		});
	});

	describe(formatTypeErrorsLine, () => {
		it("should report no errors when typecheck found none", ({ expect }) => {
			expect.assertions(1);

			expect(formatTypeErrorsLine(0, createTaggedStyles())).toBe(
				"<dim>Type Errors</dim>  <dim>no errors</dim>",
			);
		});
	});

	describe(formatBailLine, () => {
		it("should pluralize the reached package count", ({ expect }) => {
			expect.assertions(1);

			expect(formatBailLine({ notRun: 1, ran: 2 }, createTaggedStyles())).toBe(
				"<dim>     Bailed</dim>  <summaryFailed>after 2 packages</summaryFailed><dim>, 1 not run</dim>",
			);
		});
	});

	describe(formatAffectedLine, () => {
		it("should name the one related file", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatAffectedLine(
					{ affected: 1, cause: { files: ["src/leaf.luau"], kind: "related" }, total: 3 },
					createTaggedStyles(),
				),
			).toBe(
				"<dim>   Affected</dim>  1 of 3 test files <dim>(related to src/leaf.luau)</dim>",
			);
		});

		it("should count several related files", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatAffectedLine(
					{
						affected: 2,
						cause: { files: ["a.luau", "b.luau"], kind: "related" },
						total: 5,
					},
					createTaggedStyles(),
				),
			).toBe("<dim>   Affected</dim>  2 of 5 test files <dim>(related to 2 files)</dim>");
		});

		it("should name the ref a --changed run selected since", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatAffectedLine(
					{ affected: 1, cause: { kind: "changed", since: "HEAD" }, total: 3 },
					createTaggedStyles(),
				),
			).toBe("<dim>   Affected</dim>  1 of 3 test files <dim>(changed since HEAD)</dim>");
		});

		it("should count an empty list of related files", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatAffectedLine(
					{ affected: 0, cause: { files: [], kind: "related" }, total: 5 },
					createTaggedStyles(),
				),
			).toBe("<dim>   Affected</dim>  0 of 5 test files <dim>(related to 0 files)</dim>");
		});
	});

	describe("formatTestSummary optional rows", () => {
		it("should put the Affected row right after the Test Files row", ({ expect }) => {
			expect.assertions(1);

			const output = formatTestSummary({
				affected: {
					affected: 1,
					cause: { files: ["src/leaf.luau"], kind: "related" },
					total: 3,
				},
				result: fromAny({
					numFailedTests: 0,
					numPassedTests: 1,
					numPendingTests: 0,
					numTotalTests: 1,
					testResults: [makeFile({ numPassingTests: 1 })],
				}),
				styles: createTaggedStyles(),
				timing: { executionMs: 400, startTime: 0, testsMs: 100, totalMs: 500 },
			});

			expect(output).toMatch(/^<dim> Test Files<\/dim>.*\n<dim> {3}Affected<\/dim>/);
		});

		it.for([
			{ name: "absent", snapshot: undefined },
			{
				name: "idle",
				snapshot: { added: 0, matched: 0, total: 0, unmatched: 0, updated: 0 },
			},
		])(
			"should omit the snapshot rows when the snapshot summary is $name",
			({ snapshot }, { expect }) => {
				expect.assertions(4);

				const output = formatTestSummary({
					result: fromAny({
						numFailedTests: 0,
						numPassedTests: 1,
						numPendingTests: 0,
						numTotalTests: 1,
						snapshot,
						testResults: [makeFile({ numPassingTests: 1 })],
					}),
					styles: createTaggedStyles(),
					timing: {
						executionMs: 400,
						stagingMs: 30,
						startTime: 0,
						testsMs: 100,
						totalMs: 500,
					},
				});

				expect(output).not.toContain("Snapshot");
				expect(output).not.toContain("Type Errors");
				expect(output).not.toContain("Bailed");
				expect(output).toContain(
					"<dim>(environment 300ms, tests 100ms, cli 70ms, staging 30ms)</dim>",
				);
			},
		);
	});

	describe("formatTestSummary exec errors", () => {
		it("should count exec-error files as failed, not skipped", ({ expect }) => {
			expect.assertions(3);

			const summary = formatTestSummary({
				result: EXEC_ERROR_RESULT,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});

			expect(summary).toContain("1 failed");
			expect(summary).not.toContain("skipped");
			expect(summary).toContain("(1)");
		});

		it("should count exec-error files alongside passing files", ({ expect }) => {
			expect.assertions(3);

			const summary = formatTestSummary({
				result: MIXED_WITH_EXEC_ERROR_RESULT,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});

			expect(summary).toContain("1 passed");
			expect(summary).toContain("1 failed");
			expect(summary).toContain("(2)");
		});
	});

	describe("formatTestSummary type errors line", () => {
		it("should show 'no errors' when typeErrors is 0", ({ expect }) => {
			expect.assertions(1);

			const output = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING_NO_UPLOAD,
				typeErrors: 0,
			});
			const plain = stripVTControlCharacters(output);

			expect(plain).toContain("Type Errors  no errors");
		});

		it("should show failed count when typeErrors > 0", ({ expect }) => {
			expect.assertions(1);

			const output = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING_NO_UPLOAD,
				typeErrors: 3,
			});
			const plain = stripVTControlCharacters(output);

			expect(plain).toContain("Type Errors  3 failed");
		});

		it("should omit type errors line when typeErrors is undefined", ({ expect }) => {
			expect.assertions(1);

			const output = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING_NO_UPLOAD,
			});
			const plain = stripVTControlCharacters(output);

			expect(plain).not.toContain("Type Errors");
		});
	});

	describe("formatTestSummary coverage timing", () => {
		it("should show coverage bucket when coverageMs is provided", ({ expect }) => {
			expect.assertions(2);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING_COVERAGE,
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).toContain("coverage 3000ms");
			expect(plain).toContain("Duration  3250ms");
		});

		it("should subtract coverageMs from cli bucket", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING_COVERAGE,
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).toContain("cli 50ms");
		});

		it("should omit coverage bucket when coverageMs is undefined", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING,
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).not.toContain("coverage");
		});

		it("should omit coverage bucket when coverageMs is zero", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: { ...TIMING, coverageMs: 0 },
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).not.toContain("coverage");
		});
	});

	describe("formatTestSummary staging timing", () => {
		it("should show staging bucket when stagingMs is provided", ({ expect }) => {
			expect.assertions(2);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING_STAGING,
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).toContain("staging 400ms");
			expect(plain).toContain("Duration  650ms");
		});

		it("should subtract stagingMs from the cli residual", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING_STAGING,
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).toContain("cli 50ms");
		});

		it("should omit staging bucket when stagingMs is zero", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: { ...TIMING, stagingMs: 0 },
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).not.toContain("staging");
		});
	});

	describe("formatTestSummary setup timing", () => {
		it("should show setup bucket when setupMs is provided", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: {
					...TIMING,
					executionMs: 500,
					setupMs: 200,
					totalMs: 600,
				},
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).toContain("setup 200ms");
		});

		it("should subtract setupMs from environment bucket", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: {
					...TIMING,
					executionMs: 500,
					setupMs: 200,
					totalMs: 600,
				},
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).toContain("environment 200ms");
		});

		it("should clamp environment to zero when setupMs exceeds available time", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: {
					...TIMING,
					setupMs: 200,
				},
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).toContain("environment 0ms");
		});

		it("should omit setup bucket when setupMs is undefined", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: TIMING,
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).not.toContain("setup");
		});

		it("should omit setup bucket when setupMs is zero", ({ expect }) => {
			expect.assertions(1);

			const summary = formatTestSummary({
				result: PASSING_RESULT,
				styles: createPlainStyles(),
				timing: { ...TIMING, setupMs: 0 },
			});
			const plain = stripVTControlCharacters(summary);

			expect(plain).not.toContain("setup");
		});
	});

	describe("formatResult timeouts", () => {
		it("should still count the run as failed", ({ expect }) => {
			expect.assertions(2);

			const summary = formatTestSummary({
				result: TIMED_OUT_RESULT,
				styles: createPlainStyles(),
				timing: createTiming(1000),
			});

			expect(summary).toContain("1 failed");
			expect(summary).not.toContain("skipped");
		});
	});

	describe("host time", () => {
		it("should read startup and files in the Duration row when files carry host time", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = fromAny<JestResult, unknown>({
				numTotalTests: 1,
				testResults: [makeFile({ hostMs: 300.4, numPassingTests: 1 })],
			});
			const timing = {
				executionMs: 500,
				startTime: 0,
				testsMs: 0,
				totalMs: 700,
			} satisfies TimingResult;

			expect(
				formatTestSummary({ result, styles: createTaggedStyles(), timing })
					.split("\n")
					.find((line) => line.includes("Duration")),
			).toBe(
				"<dim>   Duration</dim>  700ms <dim>(startup 200ms, files 300ms, cli 200ms)</dim>",
			);
		});
	});
});
