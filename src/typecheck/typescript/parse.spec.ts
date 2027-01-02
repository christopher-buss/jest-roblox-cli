import { describe, it } from "vitest";

import type { TypeTestDiagnostic } from "../typecheck-types.ts";
import { parseTscOutput } from "./parse.ts";

describe(parseTscOutput, () => {
	it("should preserve exact paths, positions, codes, messages, and continuations", ({
		expect,
	}) => {
		expect.assertions(1);

		const output = [
			"src/(feature)/a.ts(3,4): error TS1234: First message.",
			"  Continuation detail.",
			"",
			"src/b.ts(10,20): error TS5678: Second message.",
		].join("\r\n");

		expect([...parseTscOutput(output, "tsconfig.json")]).toStrictEqual([
			[
				"src/(feature)/a.ts",
				[
					{
						code: "TS1234",
						column: 4,
						filePath: "src/(feature)/a.ts",
						line: 3,
						message: "First message.\n  Continuation detail.",
					},
				],
			],
			[
				"src/b.ts",
				[
					{
						code: "TS5678",
						column: 20,
						filePath: "src/b.ts",
						line: 10,
						message: "Second message.",
					},
				],
			],
		]);
	});

	it.for(["configs/tsconfig.test.json", "D:\\project\\tsconfig.json"])(
		"should report an error with no position against %s",
		(tsconfig, { expect }) => {
			expect.assertions(1);

			const output = [
				"error TS5058: The specified path does not exist: 'D:/project/missing.json'.",
				"  First detail.",
				"  Second detail.",
				"Found 2 errors.",
				"error TS18003: No inputs were found in config file 'tsconfig.json'.",
			].join("\r\n");

			expect([...parseTscOutput(output, tsconfig)]).toStrictEqual([
				[
					tsconfig,
					[
						{
							code: "TS5058",
							column: 0,
							filePath: tsconfig,
							line: 0,
							message:
								"The specified path does not exist: 'D:/project/missing.json'.\n  First detail.\n  Second detail.",
							stopsCheck: true,
						},
						{
							code: "TS18003",
							column: 0,
							filePath: tsconfig,
							line: 0,
							message: "No inputs were found in config file 'tsconfig.json'.",
							stopsCheck: true,
						},
					],
				],
			]);
		},
	);

	it.for(["../base/shared.json", "D:\\project\\tsconfig.json", "tsconfig.jsonc"])(
		"should mark a positioned error in %s as a config error",
		(filePath, { expect }) => {
			expect.assertions(1);

			const output = `${filePath}(1,60): error TS5108: Option has been removed.`;

			expect([...parseTscOutput(output, "tsconfig.json")]).toStrictEqual([
				[
					filePath,
					[
						{
							code: "TS5108",
							column: 60,
							filePath,
							line: 1,
							message: "Option has been removed.",
							stopsCheck: true,
						},
					],
				],
			]);
		},
	);

	it.for(["src/data.json.ts", "src/data.jsonc.ts"])(
		"should not mark a positioned error in %s as a config error",
		(filePath, { expect }) => {
			expect.assertions(1);

			const output = `${filePath}(1,2): error TS2322: Bad source.`;

			expect([...parseTscOutput(output, "tsconfig.json")]).toStrictEqual([
				[
					filePath,
					[{ code: "TS2322", column: 2, filePath, line: 1, message: "Bad source." }],
				],
			]);
		},
	);

	it("should attach a continuation across an empty output line", ({ expect }) => {
		expect.assertions(1);

		const output = ["src/a.ts(1,2): error TS1000: First.", "", "  Continued."].join("\n");

		expect([...parseTscOutput(output, "tsconfig.json")]).toStrictEqual([
			[
				"src/a.ts",
				[
					{
						code: "TS1000",
						column: 2,
						filePath: "src/a.ts",
						line: 1,
						message: "First.\n  Continued.",
					},
				],
			],
		]);
	});

	it.for([
		"src/a.ts(,2): error TS1000: Missing line.",
		"src/a.ts(1,): error TS1000: Missing column.",
		"src/a.ts(): error TS1000: Missing position.",
		"src/a.ts: error TS1000: Missing parentheses.",
	])("should reject malformed position in %s", (output, { expect }) => {
		expect.assertions(1);

		expect([...parseTscOutput(output, "tsconfig.json")]).toStrictEqual([]);
	});

	it("should parse a single error line", ({ expect }) => {
		expect.assertions(3);

		const output =
			"src/index.ts(10,5): error TS2322: Type 'string' is not assignable to type 'number'.";
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(1);

		const errors = result.get("src/index.ts");

		expect(errors).toHaveLength(1);
		expect(errors![0]).toStrictEqual({
			code: "TS2322",
			column: 5,
			filePath: "src/index.ts",
			line: 10,
			message: "Type 'string' is not assignable to type 'number'.",
		} satisfies TypeTestDiagnostic);
	});

	it("should group multiple errors for the same file", ({ expect }) => {
		expect.assertions(2);

		const output = [
			"src/index.ts(10,5): error TS2322: Type 'string' is not assignable to type 'number'.",
			"src/index.ts(20,1): error TS2345: Argument of type 'boolean' is not assignable.",
		].join("\n");
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(1);
		expect(result.get("src/index.ts")).toHaveLength(2);
	});

	it("should separate errors across multiple files", ({ expect }) => {
		expect.assertions(3);

		const output = [
			"src/a.ts(1,1): error TS2322: Error in a.",
			"src/b.ts(2,2): error TS2322: Error in b.",
		].join("\n");
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(2);
		expect(result.get("src/a.ts")).toHaveLength(1);
		expect(result.get("src/b.ts")).toHaveLength(1);
	});

	it("should merge indented continuation lines with parent", ({ expect }) => {
		expect.assertions(2);

		const output = [
			"src/index.ts(5,3): error TS2322: This expression is not callable.",
			"  Type 'ExpectString<number>' has no call signatures.",
		].join("\n");
		const result = parseTscOutput(output, "tsconfig.json");

		const errors = result.get("src/index.ts");

		expect(errors).toHaveLength(1);
		expect(errors![0]!.message).toContain("has no call signatures");
	});

	it("should return empty map for empty output", ({ expect }) => {
		expect.assertions(1);

		expect(parseTscOutput("", "tsconfig.json").size).toBe(0);
	});

	it("should skip malformed lines", ({ expect }) => {
		expect.assertions(2);

		const output = [
			"some random text",
			"src/index.ts(10,5): error TS2322: Real error.",
			"another garbage line",
		].join("\n");
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(1);
		expect(result.get("src/index.ts")).toHaveLength(1);
	});

	it("should handle Windows absolute paths", ({ expect }) => {
		expect.assertions(3);

		const output = "D:\\projects\\src\\index.ts(10,5): error TS2322: Type mismatch.";
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(1);

		const errors = result.get("D:\\projects\\src\\index.ts");

		expect(errors).toHaveLength(1);
		expect(errors![0]!.line).toBe(10);
	});

	it("should parse a diagnostic for a one-character path", ({ expect }) => {
		expect.assertions(1);

		expect([
			...parseTscOutput("a(1,2): error TS1000: Message.", "tsconfig.json"),
		]).toStrictEqual([
			[
				"a",
				[
					{
						code: "TS1000",
						column: 2,
						filePath: "a",
						line: 1,
						message: "Message.",
					},
				],
			],
		]);
	});

	it("should trim whitespace around the diagnostic message", ({ expect }) => {
		expect.assertions(1);

		expect([
			...parseTscOutput("src/a.ts(1,2): error TS1000:   Message.   ", "tsconfig.json"),
		]).toStrictEqual([
			[
				"src/a.ts",
				[
					{
						code: "TS1000",
						column: 2,
						filePath: "src/a.ts",
						line: 1,
						message: "Message.",
					},
				],
			],
		]);
	});

	it("should skip line with open paren but no close paren", ({ expect }) => {
		expect.assertions(1);

		const output = "src/index.ts(10,5: error TS2322: Missing close paren.";
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(0);
	});

	it("should skip line with position missing comma", ({ expect }) => {
		expect.assertions(1);

		const output = "src/index.ts(10): error TS2322: No column.";
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(0);
	});

	it("should ignore leading continuation line with no parent", ({ expect }) => {
		expect.assertions(1);

		const output = "  orphaned continuation line\nsrc/a.ts(1,1): error TS2322: Real.";
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(1);
	});

	it("should skip line with valid position but no error code", ({ expect }) => {
		expect.assertions(1);

		const output = "src/index.ts(10,5): some other message without TS code.";
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(0);
	});

	it("should skip line with valid position but malformed TS error code", ({ expect }) => {
		expect.assertions(1);

		const output = "src/index.ts(10,5): error TS: no digits after TS.";
		const result = parseTscOutput(output, "tsconfig.json");

		expect(result.size).toBe(0);
	});
});
