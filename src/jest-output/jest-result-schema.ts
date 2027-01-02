import { type Out, type, type Type } from "arktype";
import { stripVTControlCharacters } from "node:util";
import type { Except } from "type-fest";

import type { JestResult, TestCaseResult, TestFileResult } from "../types/jest-result-types.ts";

const OPTIONAL_NUMBER = "number | undefined";

export type UnparsedJestResult = Except<JestResult, "snapshot"> & { snapshot?: unknown };

const gapsSchema = type({ "[string]": "number" });

const jestTextSchema = type("string").pipe(stripVTControlCharacters);

const testCaseResultSchema = type.declare<TestCaseResult, { side: "out" }>().type({
	"ancestorTitles": "string[]",
	"duration?": OPTIONAL_NUMBER,
	"failureMessages": jestTextSchema.array(),
	"fullName": "string",
	"gaps?": gapsSchema.or("undefined"),
	"hostMs?": OPTIONAL_NUMBER,
	"location?": { column: "number", line: "number" },
	"numPassingAsserts?": OPTIONAL_NUMBER,
	"retryReasons?": jestTextSchema.array().or("undefined"),
	"status": "'disabled' | 'failed' | 'passed' | 'pending' | 'skipped' | 'todo'",
	"title": "string",
});

export const testFileResultSchema: Type<(In: TestFileResult) => Out<TestFileResult>> = type
	.declare<TestFileResult, { side: "out" }>()
	.type({
		"failureMessage?": jestTextSchema.or("undefined"),
		"gaps?": gapsSchema.or("undefined"),
		"hostMs?": OPTIONAL_NUMBER,
		"numFailingTests": "number",
		"numPassingTests": "number",
		"numPendingTests": "number",
		"perfStats?": type({ runtime: "number" }).or("undefined"),
		"testFilePath": "string",
		"testResults": testCaseResultSchema.array(),
		"timedOut?": "boolean | undefined",
	});

export const jestResultSchema: Type<(In: UnparsedJestResult) => Out<UnparsedJestResult>> = type
	.declare<UnparsedJestResult, { side: "out" }>()
	.type({
		"hookCauses?": "string[] | undefined",
		"numFailedTests": "number",
		"numPassedTests": "number",
		"numPendingTests": "number",
		"numTodoTests?": OPTIONAL_NUMBER,
		"numTotalTests": "number",
		"snapshot?": "unknown",
		"startTime": "number",
		"success": "boolean",
		"testResults": testFileResultSchema.array(),
	});
