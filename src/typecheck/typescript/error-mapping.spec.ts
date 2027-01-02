import { describe, it } from "vitest";

import type { RawErrorsMap, TestDefinition } from "../typecheck-types.ts";
import { createLocationsIndexMap, type FileInfo, mapErrorsToTests } from "./error-mapping.ts";

function mapSourceFileError(ignoreSourceErrors: boolean): ReturnType<typeof mapErrorsToTests> {
	const errors: RawErrorsMap = new Map([
		[
			"src/source.ts",
			[
				{
					code: "TS2322",
					column: 7,
					filePath: "src/source.ts",
					line: 1,
					message: "Type 'string' is not assignable to type 'number'.",
				},
			],
		],
	]);
	const files = new Map<string, FileInfo>([
		[
			"src/test.test-d.ts",
			{
				definitions: [
					{ name: "should pass", ancestorNames: [], end: 27, start: 0, type: "test" },
				],
				locations: createLocationsIndexMap('it("should pass", () => {});'),
			},
		],
	]);

	return mapErrorsToTests({ errors, files, ignoreSourceErrors, startTime: 123 });
}

describe("error-mapping", () => {
	describe(createLocationsIndexMap, () => {
		it("should map line:column pairs to character indices", ({ expect }) => {
			expect.assertions(3);

			const source = "abc\ndef\n";
			const indexMap = createLocationsIndexMap(source);

			expect(indexMap.get("1:1")).toBe(0);
			expect(indexMap.get("1:3")).toBe(2);
			expect(indexMap.get("2:1")).toBe(4);
		});
	});

	describe(mapErrorsToTests, () => {
		it("should mark all tests as passed when no errors exist", ({ expect }) => {
			expect.assertions(2);

			const errors: RawErrorsMap = new Map();
			const files = new Map<string, FileInfo>([
				[
					"/test.ts",
					{
						definitions: [
							{
								name: "should pass",
								ancestorNames: [],
								end: 27,
								start: 0,
								type: "test",
							},
						],
						locations: createLocationsIndexMap('it("should pass", () => {});'),
					},
				],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: Date.now() });

			expect(result.success).toBeTrue();
			expect(result.testResults[0]!.testResults[0]!.status).toBe("passed");
		});

		it("should fail the test containing the error", ({ expect }) => {
			expect.assertions(4);

			const source =
				'describe("suite", () => {\n  it("should fail", () => {\n    bad;\n  });\n});';
			const errors: RawErrorsMap = new Map([
				[
					"/test.ts",
					[
						{
							code: "TS2322",
							column: 5,
							filePath: "/test.ts",
							line: 3,
							message: "Type mismatch",
						},
					],
				],
			]);

			const definitions: Array<TestDefinition> = [
				{
					name: "suite",
					ancestorNames: [],
					end: source.length - 1,
					start: 0,
					type: "suite",
				},
				{ name: "should fail", ancestorNames: ["suite"], end: 64, start: 26, type: "test" },
			];
			const files = new Map<string, FileInfo>([
				["/test.ts", { definitions, locations: createLocationsIndexMap(source) }],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: 123 });

			expect(result.success).toBeFalse();
			expect(result.testResults[0]!.testResults[0]!.status).toBe("failed");
			expect(result.testResults[0]!.testResults[0]!.failureMessages).toHaveLength(1);
			expect(result).toMatchSnapshot();
		});

		it("should attribute error outside test blocks to file-level failure", ({ expect }) => {
			expect.assertions(3);

			const source = 'const x: number = "bad";\nit("should pass", () => {});';
			const errors: RawErrorsMap = new Map([
				[
					"/test.ts",
					[
						{
							code: "TS2322",
							column: 7,
							filePath: "/test.ts",
							line: 1,
							message: "Type mismatch",
						},
					],
				],
			]);

			const definitions: Array<TestDefinition> = [
				{ name: "should pass", ancestorNames: [], end: 52, start: 25, type: "test" },
			];
			const files = new Map<string, FileInfo>([
				["/test.ts", { definitions, locations: createLocationsIndexMap(source) }],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: 123 });

			expect(result.success).toBeFalse();
			expect(result.numFailedTests).toBePositive();
			expect(result).toMatchSnapshot();
		});

		it("should attribute an error after a finished test to the file, not that test", ({
			expect,
		}) => {
			expect.assertions(1);

			const source = 'it("should pass", () => {});\nconst x: number = "bad";';
			const errors: RawErrorsMap = new Map([
				[
					"/test.ts",
					[
						{
							code: "TS2322",
							column: 7,
							filePath: "/test.ts",
							line: 2,
							message: "Type mismatch",
						},
					],
				],
			]);
			const definitions: Array<TestDefinition> = [
				{ name: "should pass", ancestorNames: [], end: 27, start: 0, type: "test" },
			];
			const files = new Map<string, FileInfo>([
				["/test.ts", { definitions, locations: createLocationsIndexMap(source) }],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: 123 });

			const test = result.testResults[0]!.testResults.find(
				(tc) => tc.title === "should pass",
			);

			expect(test!.status).toBe("passed");
		});

		it("should fail only the test that holds the error when names repeat", ({ expect }) => {
			expect.assertions(1);

			const source = 'it("adds", () => {});\nit("adds", () => { bad; });';
			const secondStart = source.indexOf("\n") + 1;
			const errors: RawErrorsMap = new Map([
				[
					"/test.ts",
					[
						{
							code: "TS2322",
							column: 20,
							filePath: "/test.ts",
							line: 2,
							message: "Mismatch",
						},
					],
				],
			]);
			const definitions: Array<TestDefinition> = [
				{ name: "adds", ancestorNames: [], end: 20, start: 0, type: "test" },
				{
					name: "adds",
					ancestorNames: [],
					end: source.length - 1,
					start: secondStart,
					type: "test",
				},
			];
			const files = new Map<string, FileInfo>([
				["/test.ts", { definitions, locations: createLocationsIndexMap(source) }],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: 123 });

			expect(result.testResults[0]!.testResults.map(({ status }) => status)).toStrictEqual([
				"passed",
				"failed",
			]);
		});

		it("should report skipped and todo tests and count them apart", ({ expect }) => {
			expect.assertions(2);

			const definitions: Array<TestDefinition> = [
				{ name: "runs", ancestorNames: [], end: 10, start: 0, type: "test" },
				{
					name: "skips",
					ancestorNames: [],
					end: 20,
					mode: "skip",
					start: 11,
					type: "test",
				},
				{
					name: "waits",
					ancestorNames: [],
					end: 30,
					mode: "todo",
					start: 21,
					type: "test",
				},
			];
			const files = new Map<string, FileInfo>([
				["/test.ts", { definitions, locations: new Map() }],
			]);

			const result = mapErrorsToTests({ errors: new Map(), files, startTime: 123 });

			expect(result).toMatchObject({
				numFailedTests: 0,
				numPassedTests: 1,
				numPendingTests: 1,
				numTodoTests: 1,
				numTotalTests: 3,
				success: true,
				testResults: [{ numFailingTests: 0, numPassingTests: 1, numPendingTests: 1 }],
			});
			expect(result.testResults[0]!.testResults.map(({ status }) => status)).toStrictEqual([
				"passed",
				"pending",
				"todo",
			]);
		});

		it("should fail the file for a type error in a skipped test", ({ expect }) => {
			expect.assertions(2);

			const source = 'it.skip("skips", () => { bad; });';
			const errors: RawErrorsMap = new Map([
				[
					"/test.ts",
					[
						{
							code: "TS2322",
							column: 25,
							filePath: "/test.ts",
							line: 1,
							message: "Mismatch",
						},
					],
				],
			]);
			const definitions: Array<TestDefinition> = [
				{
					name: "skips",
					ancestorNames: [],
					end: source.length - 1,
					mode: "skip",
					start: 0,
					type: "test",
				},
			];
			const files = new Map<string, FileInfo>([
				["/test.ts", { definitions, locations: createLocationsIndexMap(source) }],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: 123 });

			expect(result).toMatchObject({ numFailedTests: 1, numPendingTests: 1, success: false });
			expect(result.testResults[0]!.testResults).toMatchObject([
				{
					failureMessages: ["TS2322: Mismatch"],
					status: "failed",
					title: "<file-level type error>",
				},
				{ failureMessages: [], status: "pending", title: "skips" },
			]);
		});

		it("should collect multiple errors in the same test", ({ expect }) => {
			expect.assertions(1);

			const source = 'it("should fail", () => {\n  a;\n  b;\n});';
			const errors: RawErrorsMap = new Map([
				[
					"/test.ts",
					[
						{
							code: "TS2322",
							column: 3,
							filePath: "/test.ts",
							line: 2,
							message: "Error one",
						},
						{
							code: "TS2322",
							column: 3,
							filePath: "/test.ts",
							line: 3,
							message: "Error two",
						},
					],
				],
			]);

			const definitions: Array<TestDefinition> = [
				{ name: "should fail", ancestorNames: [], end: 39, start: 0, type: "test" },
			];
			const files = new Map<string, FileInfo>([
				["/test.ts", { definitions, locations: createLocationsIndexMap(source) }],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: Date.now() });

			expect(result.testResults[0]!.testResults[0]!.failureMessages).toHaveLength(2);
		});

		it("should handle mixed files with and without errors", ({ expect }) => {
			expect.assertions(4);

			const errors: RawErrorsMap = new Map([
				[
					"/fail.ts",
					[
						{
							code: "TS2322",
							column: 1,
							filePath: "/fail.ts",
							line: 1,
							message: "Error",
						},
					],
				],
			]);

			const files = new Map<string, FileInfo>([
				[
					"/fail.ts",
					{
						definitions: [
							{
								name: "should fail",
								ancestorNames: [],
								end: 27,
								start: 0,
								type: "test",
							},
						],
						locations: createLocationsIndexMap('it("should fail", () => {});'),
					},
				],
				[
					"/pass.ts",
					{
						definitions: [
							{
								name: "should pass",
								ancestorNames: [],
								end: 27,
								start: 0,
								type: "test",
							},
						],
						locations: createLocationsIndexMap('it("should pass", () => {});'),
					},
				],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: 123 });

			expect(result).toMatchSnapshot();

			expect(result.numFailedTests).toBe(1);
			expect(result.numPassedTests).toBe(1);
			expect(result.numTotalTests).toBe(2);
		});

		it("should surface errors for non-test source files as source-level failures", ({
			expect,
		}) => {
			expect.assertions(5);

			const result = mapSourceFileError(false);

			const sourceResult = result.testResults.find(
				(file) => file.testFilePath === "src/source.ts",
			);

			expect(result.success).toBeFalse();
			expect(result.numFailedTests).toBe(1);
			expect(sourceResult).toBeDefined();
			expect(sourceResult!.testResults[0]!.failureMessages[0]).toContain("TS2322");
			expect(result).toMatchSnapshot();
		});

		it("should suppress non-test source file errors when ignoreSourceErrors is true", ({
			expect,
		}) => {
			expect.assertions(4);

			const result = mapSourceFileError(true);

			expect(result.success).toBeTrue();
			expect(result.numFailedTests).toBe(0);
			expect(
				result.testResults.find((file) => file.testFilePath === "src/source.ts"),
			).toBeUndefined();
			expect(result).toMatchSnapshot();
		});

		it.for([true, false])(
			"should report a config error when ignoreSourceErrors is %s",
			(ignoreSourceErrors, { expect }) => {
				expect.assertions(3);

				const errors: RawErrorsMap = new Map([
					[
						"configs/typecheck",
						[
							{
								code: "TS5058",
								column: 0,
								filePath: "configs/typecheck",
								line: 0,
								message: "The specified path does not exist.",
								stopsCheck: true,
							},
						],
					],
				]);

				const result = mapErrorsToTests({
					errors,
					files: new Map(),
					ignoreSourceErrors,
					startTime: 123,
				});

				expect(result.success).toBeFalse();
				expect(result.numFailedTests).toBe(1);
				expect(result.testResults).toStrictEqual([
					{
						numFailingTests: 1,
						numPassingTests: 0,
						numPendingTests: 0,
						testFilePath: "configs/typecheck",
						testResults: [
							{
								ancestorTitles: [],
								failureMessages: ["TS5058: The specified path does not exist."],
								fullName: "<source type error>",
								status: "failed",
								title: "<source type error>",
							},
						],
					},
				]);
			},
		);

		it("should report a file with a config error beside a source error when ignoreSourceErrors is true", ({
			expect,
		}) => {
			expect.assertions(1);

			const position = { column: 1, filePath: "shared", line: 1 };
			const errors: RawErrorsMap = new Map([
				[
					"shared",
					[
						{ ...position, code: "TS2322", message: "Bad source." },
						{ ...position, code: "TS5108", message: "Bad option.", stopsCheck: true },
					],
				],
			]);

			const result = mapErrorsToTests({
				errors,
				files: new Map(),
				ignoreSourceErrors: true,
				startTime: 123,
			});

			expect(result.testResults.map(({ testFilePath }) => testFilePath)).toStrictEqual([
				"shared",
			]);
		});

		it("should produce correct JestResult counts", ({ expect }) => {
			expect.assertions(4);

			const errors: RawErrorsMap = new Map();
			const files = new Map<string, FileInfo>([
				[
					"/test.ts",
					{
						definitions: [
							{
								name: "should a",
								ancestorNames: [],
								end: 23,
								start: 0,
								type: "test",
							},
							{
								name: "should b",
								ancestorNames: [],
								end: 48,
								start: 25,
								type: "test",
							},
						],
						locations: createLocationsIndexMap(
							'it("should a", () => {});\nit("should b", () => {});',
						),
					},
				],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: Date.now() });

			expect(result.numTotalTests).toBe(2);
			expect(result.numPassedTests).toBe(2);
			expect(result.numFailedTests).toBe(0);
			expect(result.success).toBeTrue();
		});

		it("should treat error with out-of-bounds position as file-level failure", ({ expect }) => {
			expect.assertions(1);

			const source = 'it("should pass", () => {});';
			const errors: RawErrorsMap = new Map([
				[
					"/test.ts",
					[
						{
							code: "TS2322",
							column: 1,
							filePath: "/test.ts",
							line: 999,
							message: "Out of bounds",
						},
					],
				],
			]);

			const files = new Map<string, FileInfo>([
				[
					"/test.ts",
					{
						definitions: [
							{
								name: "should pass",
								ancestorNames: [],
								end: 27,
								start: 0,
								type: "test",
							},
						],
						locations: createLocationsIndexMap(source),
					},
				],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: Date.now() });

			expect(result.numFailedTests).toBe(1);
		});

		it("should attribute an end-boundary diagnostic to the innermost overlapping test", ({
			expect,
		}) => {
			expect.assertions(1);

			const source = 'it("outer", () => { it("inner", () => { bad; }); });';
			const badIndex = source.indexOf("bad");
			const innerStart = source.indexOf('it("inner"');
			const errors: RawErrorsMap = new Map([
				[
					"src/nested.spec.ts",
					[
						{
							code: "TS2322",
							column: badIndex + 1,
							filePath: "src/nested.spec.ts",
							line: 1,
							message: "Nested mismatch",
						},
					],
				],
			]);
			const files = new Map<string, FileInfo>([
				[
					"src/nested.spec.ts",
					{
						definitions: [
							{
								name: "outer",
								ancestorNames: [],
								end: source.length,
								start: 0,
								type: "test",
							},
							{
								name: "inner",
								ancestorNames: ["outer"],
								end: badIndex,
								start: innerStart,
								type: "test",
							},
						],
						locations: createLocationsIndexMap(source),
					},
				],
			]);

			const result = mapErrorsToTests({ errors, files, startTime: 123 });

			expect(result.testResults[0]!.testResults).toStrictEqual([
				{
					ancestorTitles: [],
					failureMessages: [],
					fullName: "outer",
					status: "passed",
					title: "outer",
				},
				{
					ancestorTitles: ["outer"],
					failureMessages: ["TS2322: Nested mismatch"],
					fullName: "outer > inner",
					status: "failed",
					title: "inner",
				},
			]);
		});
	});
});
