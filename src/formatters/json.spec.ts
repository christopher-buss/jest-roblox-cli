import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import { MINIMAL_RESULT } from "#test/helpers/unit/format/results.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import { formatJson, writeJsonFileAsync } from "./json.ts";

const RESULT: JestResult = {
	numFailedTests: 0,
	numPassedTests: 1,
	numPendingTests: 0,
	numTotalTests: 1,
	startTime: 1000,
	success: true,
	testResults: [],
};

describe("json", () => {
	describe(formatJson, () => {
		it("should return formatted JSON string", ({ expect }) => {
			expect.assertions(1);

			const result: JestResult = {
				numFailedTests: 0,
				numPassedTests: 1,
				numPendingTests: 0,
				numTotalTests: 1,
				startTime: 1000,
				success: true,
				testResults: [],
			};

			const json = formatJson(result);

			expect(json).toBe(JSON.stringify(result, null, 2));
		});
	});

	describe("formatJson with a root", () => {
		it("should show each test file path relative to the root", ({ expect }) => {
			expect.assertions(2);

			const result = {
				...MINIMAL_RESULT,
				testResults: [
					{ ...MINIMAL_RESULT.testResults[0]!, testFilePath: "/repo/src/a.spec.luau" },
					{ ...MINIMAL_RESULT.testResults[0]!, testFilePath: "/elsewhere/b.spec.luau" },
				],
			} satisfies JestResult;

			const json = formatJson(result, { rootDir: "/repo" });

			expect(json).toContain('"testFilePath": "src/a.spec.luau"');
			expect(json).toContain('"testFilePath": "/elsewhere/b.spec.luau"');
		});
	});

	describe("formatJson with timing", () => {
		it("should add the console duration breakdown as a timing key after the result", ({
			expect,
		}) => {
			expect.assertions(1);

			const json = formatJson(RESULT, {
				timing: {
					executionMs: 500,
					setupMs: 20,
					startTime: 1000,
					testsMs: 300,
					totalMs: 700,
				},
			});

			expect(JSON.parse(json)).toStrictEqual({
				...RESULT,
				timing: {
					cliMs: 200,
					environmentMs: 180,
					setupMs: 20,
					startTime: 1000,
					testsMs: 300,
					totalMs: 700,
				},
			});
		});
	});

	describe(writeJsonFileAsync, () => {
		it("should write the timing key when given timing", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const filePath = path.resolve("fixture", "results.json");
			await writeJsonFileAsync({
				filePath,
				fileSystem,
				result: RESULT,
				rootDir: path.resolve("fixture"),
				timing: { executionMs: 100, startTime: 1000, testsMs: 100, totalMs: 150 },
			});

			expect(JSON.parse(fileSystem.readFileSync(filePath, "utf8"))).toHaveProperty("timing", {
				cliMs: 50,
				environmentMs: 0,
				startTime: 1000,
				testsMs: 100,
				totalMs: 150,
			});
		});

		it("should write JSON to file", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const temporaryDirectory = path.resolve("fixture");

			const result: JestResult = {
				numFailedTests: 0,
				numPassedTests: 2,
				numPendingTests: 0,
				numTotalTests: 2,
				startTime: 0,
				success: true,
				testResults: [],
			};

			const filePath = path.join(temporaryDirectory, "results.json");
			await writeJsonFileAsync({
				filePath,
				fileSystem,
				result,
				rootDir: temporaryDirectory,
				timing: undefined,
			});

			const content = fileSystem.readFileSync(filePath, "utf8");

			expect(content).toBe(formatJson(result, { rootDir: temporaryDirectory }));
		});

		it("should create parent directories if needed", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const temporaryDirectory = path.resolve("fixture");

			const result: JestResult = {
				numFailedTests: 0,
				numPassedTests: 0,
				numPendingTests: 0,
				numTotalTests: 0,
				startTime: 0,
				success: true,
				testResults: [],
			};

			const filePath = path.join(temporaryDirectory, "nested", "deep", "results.json");
			await writeJsonFileAsync({
				filePath,
				fileSystem,
				result,
				rootDir: temporaryDirectory,
				timing: undefined,
			});

			expect(fileSystem.existsSync(filePath)).toBeTrue();
		});
	});

	describe("formatJson snapshots", () => {
		it("should format result as JSON", ({ expect }) => {
			expect.assertions(1);

			const output = formatJson(MINIMAL_RESULT);

			expect(output).toMatchInlineSnapshot(`
			"{
			  "numFailedTests": 1,
			  "numPassedTests": 1,
			  "numPendingTests": 0,
			  "numTotalTests": 2,
			  "startTime": 1700000000000,
			  "success": false,
			  "testResults": [
			    {
			      "numFailingTests": 1,
			      "numPassingTests": 1,
			      "numPendingTests": 0,
			      "testFilePath": "src/test.spec.ts",
			      "testResults": [
			        {
			          "ancestorTitles": [
			            "TestSuite"
			          ],
			          "duration": 10,
			          "failureMessages": [],
			          "fullName": "Test passes",
			          "status": "passed",
			          "title": "passes"
			        },
			        {
			          "ancestorTitles": [
			            "TestSuite"
			          ],
			          "duration": 10,
			          "failureMessages": [
			            "Expected: 1\\nReceived: 2"
			          ],
			          "fullName": "Test fails",
			          "status": "failed",
			          "title": "fails"
			        }
			      ]
			    }
			  ]
			}"
		`);
		});
	});
});
