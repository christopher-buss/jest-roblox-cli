import { fromPartial } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import type { GapRecord } from "../gaps/gaps.ts";
import type { JestResult, TestCaseResult, TestFileResult } from "../types/jest-result-types.ts";
import { applyHostTime } from "./apply.ts";

const FILE = "ServerScriptService/PkgREngine/time.spec";

function testCase(fullName: string, status: TestCaseResult["status"] = "passed"): TestCaseResult {
	return fromPartial<TestCaseResult>({ duration: 0, fullName, status });
}

function file(testResults: Array<TestCaseResult>, testFilePath = FILE): TestFileResult {
	return fromPartial<TestFileResult>({ testFilePath, testResults });
}

function result(...testResults: Array<TestFileResult>): JestResult {
	return fromPartial<JestResult>({ testResults });
}

describe(applyHostTime, () => {
	it("should put each attributed host time on its file and test, by position", ({ expect }) => {
		expect.assertions(1);

		const jest = result(
			file([testCase("first"), testCase("skipped", "skipped"), testCase("third")]),
			file([testCase("unseen")], "ServerScriptService/PkgREngine/other.spec"),
		);
		const record = {
			attributed: [
				{ file: FILE, gaps: {}, hostMs: 12.5 },
				{ file: FILE, gaps: {}, hostMs: 4, position: 1, test: "first" },
				{ file: FILE, gaps: {}, hostMs: 6.25, position: 3, test: "third" },
			],
			unattributed: {},
		} satisfies GapRecord;

		applyHostTime(jest, record);

		expect(
			jest.testResults.map((entry) => {
				return [
					entry.hostMs,
					entry.testResults.map((test) => [test.hostMs, test.duration]),
				];
			}),
		).toStrictEqual([
			[
				12.5,
				[
					[4, 0],
					[undefined, 0],
					[6.25, 0],
				],
			],
			[undefined, [[undefined, 0]]],
		]);
	});

	it("should leave a result alone when its entry names no result", ({ expect }) => {
		expect.assertions(1);

		const jest = result(file([testCase("only")]));
		const record = {
			attributed: [
				{ file: FILE, gaps: {}, hostMs: 3, position: 2, test: "missing" },
				{ file: "ServerScriptService/PkgREngine/gone.spec", gaps: {}, hostMs: 5 },
			],
			unattributed: {},
		} satisfies GapRecord;

		applyHostTime(jest, record);

		expect(
			jest.testResults.map((entry) => [
				entry.hostMs,
				entry.testResults.map((test) => test.hostMs),
			]),
		).toStrictEqual([[undefined, [undefined]]]);
	});

	it("should keep a file's host time when its gap record carries no timing", ({ expect }) => {
		expect.assertions(1);

		const jest = result({ ...file([]), hostMs: 12.5 });
		applyHostTime(jest, {
			attributed: [{ file: FILE, gaps: { "Class.Member": 1 } }],
		});

		expect(jest.testResults[0]!.hostMs).toBe(12.5);
	});
});
