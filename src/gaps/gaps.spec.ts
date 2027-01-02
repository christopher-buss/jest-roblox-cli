import { fromPartial } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { MissingGapRecordError } from "../errors/infrastructure-failure.ts";
import type { JestResult, TestCaseResult, TestFileResult } from "../types/jest-result-types.ts";
import type { GapRecord } from "./gaps.ts";
import { applyFailureGaps, applyGapRecord, listBlocked } from "./gaps.ts";

const FILE = "ServerScriptService/PkgREngine/gap.spec";

function testCase(fullName: string, status: TestCaseResult["status"] = "passed"): TestCaseResult {
	return fromPartial<TestCaseResult>({ failureMessages: [], fullName, status });
}

function file(testResults: Array<TestCaseResult>, testFilePath = FILE): TestFileResult {
	return fromPartial<TestFileResult>({ testFilePath, testResults });
}

function result(...testResults: Array<TestFileResult>): JestResult {
	return fromPartial<JestResult>({ success: true, testResults });
}

function gapRecord(
	attributed: Array<Partial<GapRecord["attributed"][number]>>,
	unattributed: GapRecord["unattributed"] = {},
): GapRecord {
	return fromPartial<GapRecord>({ attributed, unattributed });
}

describe("gaps", () => {
	describe(applyGapRecord, () => {
		it("should block a passing test that caught a gap, and fail the run", ({ expect }) => {
			expect.assertions(4);

			const jest = result(file([testCase("caught"), testCase("clean")]));
			applyGapRecord(
				jest,
				gapRecord([
					{ file: FILE, gaps: {} },
					{
						file: FILE,
						gaps: { "BasePart.GetTouchingParts": 1 },
						position: 1,
						test: "caught",
					},
					{ file: FILE, gaps: {}, position: 2, test: "clean" },
				]),
			);

			const [gapFile] = jest.testResults;

			expect(gapFile!.gaps).toStrictEqual({});
			expect(gapFile!.testResults.map((test) => [test.status, test.gaps])).toStrictEqual([
				["passed", { "BasePart.GetTouchingParts": 1 }],
				["passed", {}],
			]);
			expect(jest.success).toBeFalse();
			expect(listBlocked(jest).map((blocked) => blocked.test!.fullName)).toStrictEqual([
				"caught",
			]);
		});

		it("should block every test in a file with a file-level gap", ({ expect }) => {
			expect.assertions(1);

			const jest = result(file([testCase("first"), testCase("second", "failed")]));
			applyGapRecord(
				jest,
				gapRecord([
					{ file: FILE, gaps: { "Sound.Pitch": 2 } },
					{ file: FILE, gaps: { script: 1 }, position: 1, test: "first" },
					{ file: FILE, gaps: {}, position: 2, test: "second" },
				]),
			);

			expect(
				listBlocked(jest).map((blocked) => [blocked.test!.fullName, blocked.gaps]),
			).toStrictEqual([
				["first", { "script": 1, "Sound.Pitch": 2 }],
				["second", { "Sound.Pitch": 2 }],
			]);
		});

		it("should keep two tests of one name apart by position", ({ expect }) => {
			expect.assertions(2);

			const jest = result(file([testCase("same"), testCase("same", "failed")]));
			applyGapRecord(
				jest,
				gapRecord([
					{ file: FILE, gaps: { "Sound.Pitch": 1 }, position: 1, test: "same" },
					{ file: FILE, gaps: {}, position: 2, test: "same" },
				]),
			);

			expect(jest.testResults[0]!.testResults.map((test) => test.gaps)).toStrictEqual([
				{ "Sound.Pitch": 1 },
				{},
			]);
			expect(listBlocked(jest).map((blocked) => blocked.test!.status)).toStrictEqual([
				"passed",
			]);
		});

		it("should refuse a record that names another test at a position", ({ expect }) => {
			expect.assertions(1);

			const jest = result(file([testCase("a"), testCase("b")]));

			expect(() => {
				applyGapRecord(
					jest,
					gapRecord([
						{ file: FILE, gaps: {}, position: 1, test: "b" },
						{ file: FILE, gaps: {}, position: 2, test: "a" },
					]),
				);
			}).toThrow(
				new MissingGapRecordError(
					`The run reported "b" as test 1 of ${FILE}, but the result there is "a"`,
				),
			);
		});

		it("should give a raise outside every test file to every file", ({ expect }) => {
			expect.assertions(1);

			const other = "ServerScriptService/PkgREngine/other.spec";
			const jest = result(file([testCase("a")]), file([testCase("b")], other));
			applyGapRecord(
				jest,
				gapRecord(
					[
						{ file: FILE, gaps: {}, position: 1, test: "a" },
						{ file: other, gaps: {}, position: 1, test: "b" },
					],
					{ require: 1 },
				),
			);

			expect(jest.testResults.map((entry) => entry.gaps)).toStrictEqual([
				{ require: 1 },
				{ require: 1 },
			]);
		});

		it("should block every test that ran when the run attributed no gap to a file", ({
			expect,
		}) => {
			expect.assertions(2);

			const other = "ServerScriptService/PkgREngine/other.spec";
			const jest = result(file([testCase("a")]), file([testCase("b", "failed")], other));
			applyGapRecord(jest, gapRecord([], { "BasePart.GetTouchingParts": 1 }));

			expect(listBlocked(jest).map((blocked) => blocked.test!.fullName)).toStrictEqual([
				"a",
				"b",
			]);
			expect(jest.success).toBeFalse();
		});

		it("should give a file's gaps to each test when the run attributed none to its tests", ({
			expect,
		}) => {
			expect.assertions(1);

			const jest = result(file([testCase("a"), testCase("b")]));
			applyGapRecord(jest, gapRecord([{ file: FILE, gaps: { "Sound.Pitch": 1 } }]));

			expect(
				listBlocked(jest).map((blocked) => [blocked.test!.fullName, blocked.gaps]),
			).toStrictEqual([
				["a", { "Sound.Pitch": 1 }],
				["b", { "Sound.Pitch": 1 }],
			]);
		});

		it("should refuse a file with no record when the run attributed other files", ({
			expect,
		}) => {
			expect.assertions(1);

			const other = "ServerScriptService/PkgREngine/other.spec";
			const jest = result(file([testCase("a")]), file([testCase("b")], other));

			expect(() => {
				applyGapRecord(
					jest,
					gapRecord([
						{ file: FILE, gaps: {} },
						{ file: FILE, gaps: {}, position: 1, test: "a" },
					]),
				);
			}).toThrow(new MissingGapRecordError(`The run has no gap record for "b" in ${other}`));
		});

		it("should not block on the one ResolveModulePath raise of the Jest feature probe", ({
			expect,
		}) => {
			expect.assertions(3);

			const jest = result(file([testCase("a")]));
			applyGapRecord(
				jest,
				gapRecord([{ file: FILE, gaps: {}, position: 1, test: "a" }], {
					"ScriptService.ResolveModulePath": 1,
				}),
			);

			expect(jest.testResults[0]!.gaps).toStrictEqual({});
			expect(listBlocked(jest)).toStrictEqual([]);
			expect(jest.success).toBeTrue();
		});

		it("should block a test that calls ResolveModulePath itself", ({ expect }) => {
			expect.assertions(1);

			const jest = result(file([testCase("resolves"), testCase("clean")]));
			applyGapRecord(
				jest,
				gapRecord(
					[
						{
							file: FILE,
							gaps: { "ScriptService.ResolveModulePath": 1 },
							position: 1,
							test: "resolves",
						},
						{ file: FILE, gaps: {}, position: 2, test: "clean" },
					],
					{ "ScriptService.ResolveModulePath": 1 },
				),
			);

			expect(
				listBlocked(jest).map((blocked) => [blocked.test!.fullName, blocked.gaps]),
			).toStrictEqual([["resolves", { "ScriptService.ResolveModulePath": 1 }]]);
		});

		it("should block every file on a ResolveModulePath raise outside every test file beyond the probe", ({
			expect,
		}) => {
			expect.assertions(1);

			const jest = result(file([testCase("a")]));
			applyGapRecord(
				jest,
				gapRecord([{ file: FILE, gaps: {}, position: 1, test: "a" }], {
					"ScriptService.ResolveModulePath": 2,
				}),
			);

			expect(jest.testResults[0]!.gaps).toStrictEqual({
				"ScriptService.ResolveModulePath": 1,
			});
		});

		it("should leave a run with no gap passing", ({ expect }) => {
			expect.assertions(2);

			const jest = result(file([testCase("a"), testCase("skipped", "pending")]));
			applyGapRecord(jest, gapRecord([{ file: FILE, gaps: {}, position: 1, test: "a" }]));

			expect(jest.success).toBeTrue();
			expect(jest.testResults[0]!.testResults.map((test) => test.gaps)).toStrictEqual([
				{},
				{},
			]);
		});

		it("should leave a file of skipped tests and a file with no tests clean", ({ expect }) => {
			expect.assertions(2);

			const other = "ServerScriptService/PkgREngine/empty.spec";
			const jest = result(file([testCase("skipped", "pending")]), file([], other));
			applyGapRecord(jest, gapRecord([{ file: other, gaps: {} }]));

			expect(listBlocked(jest)).toStrictEqual([]);
			expect(jest.success).toBeTrue();
		});

		it("should refuse a test that ran with no gap record", ({ expect }) => {
			expect.assertions(1);

			const jest = result(file([testCase("a"), testCase("unreported", "failed")]));

			expect(() => {
				applyGapRecord(jest, gapRecord([{ file: FILE, gaps: {}, position: 1, test: "a" }]));
			}).toThrow(
				new MissingGapRecordError(`The run has no gap record for "unreported" in ${FILE}`),
			);
		});

		it("should refuse a reported test with no result", ({ expect }) => {
			expect.assertions(1);

			const jest = result(file([testCase("a")]));

			expect(() => {
				applyGapRecord(
					jest,
					gapRecord([
						{ file: FILE, gaps: {}, position: 1, test: "a" },
						{ file: FILE, gaps: {}, position: 2, test: "lost" },
					]),
				);
			}).toThrow(
				new MissingGapRecordError(
					`The run reported "lost" in ${FILE}, but has no result for it`,
				),
			);
		});

		it("should refuse a reported file with no result", ({ expect }) => {
			expect.assertions(1);

			const jest = result();

			expect(() => {
				applyGapRecord(jest, gapRecord([{ file: FILE, gaps: {} }]));
			}).toThrow(
				new MissingGapRecordError(`The run reported ${FILE}, but has no result for it`),
			);
		});

		it("should block a file that failed to run with a gap", ({ expect }) => {
			expect.assertions(2);

			const failed = fromPartial<TestFileResult>({
				failureMessage: "NotEmulated: require",
				testFilePath: FILE,
				testResults: [],
			});
			const jest = result(failed);
			applyGapRecord(jest, gapRecord([{ file: FILE, gaps: { require: 1 } }]));

			expect(listBlocked(jest)).toStrictEqual([{ file: failed, gaps: { require: 1 } }]);
			expect(jest.success).toBeFalse();
		});
	});

	describe(applyFailureGaps, () => {
		it("should give every gap of a run that produced no result to its files", ({ expect }) => {
			expect.assertions(2);

			const failed = fromPartial<TestFileResult>({
				failureMessage: "The run deadlocked",
				testFilePath: "<exec-error>",
				testResults: [],
			});
			const jest = result(failed);
			applyFailureGaps(
				jest,
				gapRecord(
					[
						{ file: FILE, gaps: { script: 1 } },
						{ file: FILE, gaps: { script: 2 }, position: 1, test: "a" },
					],
					{ require: 1 },
				),
			);

			expect(failed.gaps).toStrictEqual({ require: 1, script: 3 });
			expect(listBlocked(jest)).toHaveLength(1);
		});

		it("should not block on the Jest feature probe", ({ expect }) => {
			expect.assertions(1);

			const failed = fromPartial<TestFileResult>({
				failureMessage: "The run deadlocked",
				testFilePath: "<exec-error>",
				testResults: [],
			});
			const jest = result(failed);
			applyFailureGaps(jest, gapRecord([], { "ScriptService.ResolveModulePath": 1 }));

			expect(listBlocked(jest)).toStrictEqual([]);
		});
	});
});
