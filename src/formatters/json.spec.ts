import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import { MINIMAL_RESULT } from "#test/helpers/unit/format-results.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import { formatJson, writeJsonFileAsync } from "./json.ts";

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

		const json = formatJson(result, "/repo");

		expect(json).toContain('"testFilePath": "src/a.spec.luau"');
		expect(json).toContain('"testFilePath": "/elsewhere/b.spec.luau"');
	});
});

describe(writeJsonFileAsync, () => {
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
		await writeJsonFileAsync({ filePath, fileSystem, result, rootDir: temporaryDirectory });

		const content = fileSystem.readFileSync(filePath, "utf8");

		expect(content).toBe(formatJson(result, temporaryDirectory));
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
		await writeJsonFileAsync({ filePath, fileSystem, result, rootDir: temporaryDirectory });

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
