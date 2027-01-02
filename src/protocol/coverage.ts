import { type Type, type } from "arktype";

export const COVERAGE_GLOBAL = "__jest_roblox_cov";

export type CoverageBucket = "b" | "f" | "s";

export interface PerTestCoverageEntry {
	delta: Record<string, { hits?: Array<number>; s: Array<number> }>;
	testCaseId: string;
	testFilePath: string;
}

export const perTestCoverageSchema: Type<Array<PerTestCoverageEntry>> = type({
	delta: type({ "[string]": { "hits?": "number[]", "s": "number[]" } }),
	testCaseId: "string",
	testFilePath: "string",
}).array();
