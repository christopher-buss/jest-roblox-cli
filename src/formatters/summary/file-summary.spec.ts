import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { createTaggedStyles } from "#test/helpers/unit/format/tagged-styles.ts";
import type { JestResult, TestCaseResult, TestFileResult } from "../../types/jest-result-types.ts";
import { computeProjectStats, formatFileSummary } from "./file-summary.ts";

const options = {
	color: false,
	rootDir: "/repo",
	verbose: false,
	version: "1.0.0",
};

function makeTest(overrides: Partial<TestCaseResult>): TestCaseResult {
	return fromAny({
		ancestorTitles: ["suite"],
		failureMessages: [],
		fullName: "suite test",
		status: "passed",
		title: "test",
		...overrides,
	});
}

function makeFile(overrides: Partial<TestFileResult>): TestFileResult {
	return {
		numFailingTests: 0,
		numPassingTests: 0,
		numPendingTests: 0,
		testFilePath: "src/example.spec.ts",
		testResults: [],
		...overrides,
	};
}

describe("file-summary", () => {
	describe(formatFileSummary, () => {
		it("should render a collected file with no tests as passed", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatFileSummary({ file: makeFile({}), options, styles: createTaggedStyles() }),
			).toBe(
				" <pass>✓</pass> <dir>src/</dir><file>example.spec.ts</file> <dim>(0 tests</dim><dim>)</dim>",
			);
		});

		it("should show an absolute test file path relative to the run root", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatFileSummary({
					file: makeFile({ testFilePath: "/repo/modules/app/src/a.spec.luau" }),
					options,
					styles: createTaggedStyles(),
				}),
			).toBe(
				" <pass>✓</pass> <dir>modules/app/src/</dir><file>a.spec.luau</file> <dim>(0 tests</dim><dim>)</dim>",
			);
		});

		it("should render an all-pending file through the pending style", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatFileSummary({
					file: makeFile({ numPendingTests: 2 }),
					options,
					styles: createTaggedStyles(),
				}),
			).toBe(
				" <pending>↓</pending> <dir>src/</dir><file>example.spec.ts</file> <dim>(2 tests)</dim>",
			);
		});

		it("should mark an abandoned project with the clock, not the cross", ({ expect }) => {
			expect.assertions(1);

			const file = makeFile({
				failureMessage: "Timed out after 60s, aborting tests. Raise test.projectTimeout",
				testFilePath: "<exec-error>",
				timedOut: true,
			});

			expect(formatFileSummary({ file, options, styles: createTaggedStyles() })).toBe(
				" <pending>⏱</pending> <file><exec-error></file>",
			);
		});

		it("should render failed groups and individual statuses on separate lines", ({
			expect,
		}) => {
			expect.assertions(1);

			const file = makeFile({
				numFailingTests: 1,
				numPassingTests: 1,
				testResults: [
					makeTest({ duration: 10, title: "passes" }),
					makeTest({
						duration: 400,
						fullName: "suite fails",
						status: "failed",
						title: "fails",
					}),
					makeTest({ fullName: "suite waits", status: "todo", title: "waits" }),
				],
			});

			expect(
				formatFileSummary({ file, options, styles: createTaggedStyles() }),
			).toMatchSnapshot();
		});

		it("should mark a describe group without failures as passed inside a failed file", ({
			expect,
		}) => {
			expect.assertions(1);

			const file = makeFile({
				numFailingTests: 1,
				testResults: [
					makeTest({ ancestorTitles: ["idle"], status: "skipped", title: "skips" }),
					makeTest({ duration: 5, status: "failed", title: "fails" }),
				],
			});

			expect(formatFileSummary({ file, options, styles: createTaggedStyles() })).toContain(
				"<pass>   ✓</pass><fail> idle</fail> <dim>(1 tests)</dim>\n",
			);
		});

		it("should mark a thrown file with the cross", ({ expect }) => {
			expect.assertions(1);

			const file = makeFile({ failureMessage: "boom", testFilePath: "<exec-error>" });

			expect(formatFileSummary({ file, options, styles: createTaggedStyles() })).toBe(
				" <fail>✗</fail> <file><exec-error></file>",
			);
		});

		it("should omit the duration of a failed test that reports none", ({ expect }) => {
			expect.assertions(1);

			const file = makeFile({
				numFailingTests: 1,
				testResults: [makeTest({ status: "failed", title: "fails" })],
			});

			expect(formatFileSummary({ file, options, styles: createTaggedStyles() })).toContain(
				"<fail>     × fails</fail>",
			);
		});

		it("should render only passing tests in verbose passed-file output", ({ expect }) => {
			expect.assertions(1);

			const file = makeFile({
				numPassingTests: 1,
				numPendingTests: 1,
				testResults: [
					makeTest({ duration: 25 }),
					makeTest({ status: "skipped", title: "skip" }),
				],
			});

			expect(
				formatFileSummary({
					file,
					options: { ...options, verbose: true },
					styles: createTaggedStyles(),
				}),
			).toMatchSnapshot();
		});

		it("should omit durations when passed tests do not report one", ({ expect }) => {
			expect.assertions(1);

			const file = makeFile({ numPassingTests: 1, testResults: [makeTest({})] });

			expect(formatFileSummary({ file, options, styles: createTaggedStyles() })).toBe(
				" <pass>✓</pass> <dir>src/</dir><file>example.spec.ts</file> <dim>(1 tests</dim><dim>)</dim>",
			);
		});

		it("should omit durations from verbose test rows when they are not reported", ({
			expect,
		}) => {
			expect.assertions(1);

			const file = makeFile({ numPassingTests: 1, testResults: [makeTest({})] });

			expect(
				formatFileSummary({
					file,
					options: { ...options, verbose: true },
					styles: createTaggedStyles(),
				}),
			).toBe(
				" <pass>✓</pass> <dir>src/</dir><file>example.spec.ts</file> <dim>(1 tests</dim><dim>)</dim>\n" +
					"<pass>  ✓ suite test</pass>",
			);
		});
	});

	describe(computeProjectStats, () => {
		it("should classify files and sum durations for tests that executed", ({ expect }) => {
			expect.assertions(1);

			const result: JestResult = fromAny({
				numTotalTests: 6,
				testResults: [
					makeFile({
						numFailingTests: 1,
						testResults: [makeTest({ duration: 10, status: "failed" })],
					}),
					makeFile({ failureMessage: "boom" }),
					makeFile({
						numPendingTests: 2,
						testResults: [makeTest({ duration: 99, status: "skipped" })],
					}),
					makeFile({ numPassingTests: 1, testResults: [makeTest({ duration: 20 })] }),
				],
			});

			expect(computeProjectStats(result)).toStrictEqual({
				durationMs: 30,
				failedFiles: 2,
				passedFiles: 1,
				skippedFiles: 1,
				totalTests: 6,
			});
		});
	});

	describe("host time", () => {
		it("should show the host time of a passed file and each verbose test", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatFileSummary({
					file: makeFile({
						hostMs: 12.4,
						numPassingTests: 1,
						testResults: [makeTest({ duration: 0, hostMs: 7.6 })],
					}),
					options: { ...options, verbose: true },
					styles: createTaggedStyles(),
				}).split("\n"),
			).toStrictEqual([
				" <pass>✓</pass> <dir>src/</dir><file>example.spec.ts</file> <dim>(1 tests</dim><dim> -</dim><fast> 12<dim>ms</dim></fast><dim>)</dim>",
				"<pass>  ✓ suite test</pass><fast> 8<dim>ms</dim></fast>",
			]);
		});

		it("should show the host time of a failed file, its groups and its tests", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatFileSummary({
					file: makeFile({
						hostMs: 20.2,
						numFailingTests: 1,
						numPassingTests: 1,
						testResults: [
							makeTest({ duration: 0, hostMs: 3.4, title: "passes" }),
							makeTest({
								duration: 0,
								hostMs: 5.4,
								status: "failed",
								title: "fails",
							}),
						],
					}),
					options,
					styles: createTaggedStyles(),
				}).split("\n"),
			).toStrictEqual([
				"<fail> ❯ src/example.spec.ts</fail> <dim>(2 tests | </dim><summaryFailed>1 failed</summaryFailed><dim> -</dim><fast> 20<dim>ms</dim></fast><dim>)</dim>",
				"<fail>   ❯ suite</fail> <dim>(2 tests | </dim><summaryFailed>1 failed</summaryFailed><dim>)</dim><fast> 8<dim>ms</dim></fast>",
				"<pass>     ✓</pass><fail> passes</fail><fast> 3<dim>ms</dim></fast>",
				"<fail>     × fails</fail><fast> 5<dim>ms</dim></fast>",
			]);
		});

		it("should total the project's host time", ({ expect }) => {
			expect.assertions(1);

			const testResults = [makeFile({ hostMs: 12.4 }), makeFile({ hostMs: 30.2 })];

			expect(computeProjectStats(fromAny({ testResults })).durationMs).toBe(42);
		});
	});
});
