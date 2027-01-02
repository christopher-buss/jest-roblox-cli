import { fromPartial } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import type { SourceMapper } from "../../source-mapper/index.ts";
import type { JestResult, TestCaseResult, TestFileResult } from "../../types/jest-result-types.ts";
import { formatGapSummary } from "./gap-summary.ts";

function testCase(fullName: string, gaps: Record<string, number> = {}): TestCaseResult {
	return fromPartial<TestCaseResult>({ fullName, gaps, status: "passed" });
}

function file(overrides: Partial<TestFileResult>): TestFileResult {
	return fromPartial<TestFileResult>({
		gaps: {},
		testFilePath: "src/gap.spec.ts",
		testResults: [],
		...overrides,
	});
}

function result(...testResults: Array<TestFileResult>): JestResult {
	return fromPartial<JestResult>({ testResults });
}

describe(formatGapSummary, () => {
	it("should return undefined when no test is Blocked", ({ expect }) => {
		expect.assertions(1);

		expect(
			formatGapSummary(result(file({ testResults: [testCase("clean")] })), {
				rootDir: "/repo",
			}),
		).toBeUndefined();
	});

	it("should name each Blocked test with its gaps, sorted by member", ({ expect }) => {
		expect.assertions(1);

		const summary = formatGapSummary(
			result(
				file({
					testResults: [
						testCase(
							"r-engine gap touches a part",
							Object.fromEntries([
								["Workspace.Gravity", 2],
								["BasePart.GetTouchingParts", 1],
							]),
						),
						testCase("r-engine gap runs clean"),
					],
				}),
			),
			{ rootDir: "/repo" },
		);

		expect(summary).toBe(
			[
				"Blocked (1):",
				"  src/gap.spec.ts > r-engine gap touches a part",
				"    BasePart.GetTouchingParts  1 raise",
				"    Workspace.Gravity  2 raises",
			].join("\n"),
		);
	});

	it("should block every test of a file with a file-level gap, and name a file with no test", ({
		expect,
	}) => {
		expect.assertions(1);

		const summary = formatGapSummary(
			result(
				file({
					gaps: { require: 1 },
					testResults: [testCase("first"), testCase("second")],
				}),
				file({ gaps: { script: 1 }, testFilePath: "src/broken.spec.ts" }),
			),
			{ rootDir: "/repo" },
		);

		expect(summary).toBe(
			[
				"Blocked (3):",
				"  src/gap.spec.ts > first",
				"    require  1 raise",
				"  src/gap.spec.ts > second",
				"    require  1 raise",
				"  src/broken.spec.ts",
				"    script  1 raise",
			].join("\n"),
		);
	});

	it("should add the position in its file to a test whose name repeats there", ({ expect }) => {
		expect.assertions(1);

		const summary = formatGapSummary(
			result(
				file({
					testResults: [
						testCase("unique", { script: 1 }),
						testCase("twice runs", { script: 1 }),
						testCase("twice runs", { script: 2 }),
					],
				}),
			),
			{ rootDir: "/repo" },
		);

		expect(summary).toBe(
			[
				"Blocked (3):",
				"  src/gap.spec.ts > unique",
				"    script  1 raise",
				"  src/gap.spec.ts > twice runs #2",
				"    script  1 raise",
				"  src/gap.spec.ts > twice runs #3",
				"    script  2 raises",
			].join("\n"),
		);
	});

	it("should show each test file by its display path", ({ expect }) => {
		expect.assertions(1);

		const sourceMapper = fromPartial<SourceMapper>({
			resolveDisplayPath: (testFilePath: string) => `shown/${testFilePath}`,
		});
		const summary = formatGapSummary(
			result(file({ testResults: [testCase("a", { script: 1 })] })),
			{ rootDir: "/repo", sourceMapper },
		);

		const summaryLines = summary!.split("\n");

		expect(summaryLines[1]).toBe("  shown/src/gap.spec.ts > a");
	});
});
