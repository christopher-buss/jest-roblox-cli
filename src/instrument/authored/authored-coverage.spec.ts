import type { Utf16Span } from "@isentinel/luau-ast/ast";
import { loadLuauParser } from "@isentinel/luau-ast/parser";
import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { buildSourceMap } from "#test/helpers/source-map.ts";
import { AUTHORED_FIXTURES } from "#test/helpers/unit/authored-fixtures.ts";
import { planAuthoredCoverage } from "./authored-coverage.ts";

const parser = loadLuauParser();

function plan({
	luau,
	map,
	source,
}: {
	luau: string;
	map: string;
	source: string;
}): ReturnType<typeof planAuthoredCoverage> {
	const parsed = parser.parse(luau);
	if (!parsed.ok) {
		throw new Error(parsed.errors.join("; "));
	}

	return planAuthoredCoverage({
		luau: parsed.root,
		luauSource: luau,
		source,
		sourceMap: map,
		sourcePath: "src/authored.ts",
	});
}

describe(planAuthoredCoverage, () => {
	it("should describe each authored item at its TypeScript location", ({ expect }) => {
		expect.assertions(3);

		const { authored } = plan(AUTHORED_FIXTURES.sloptor.authored);

		expect(authored.statements["1"]).toStrictEqual({
			construct: "ReturnStatement",
			location: { end: { column: 23, line: 2 }, start: { column: 1, line: 2 } },
		});
		expect(authored.functions["1"]).toStrictEqual({
			name: "nullish",
			location: { end: { column: 1, line: 3 }, start: { column: 0, line: 1 } },
		});
		expect(Object.keys(authored.statements)).toHaveLength(27);
	});

	it("should probe the authored statements, functions and decisions of the Luau", ({
		expect,
	}) => {
		expect.assertions(4);

		const { authored, result } = plan(AUTHORED_FIXTURES.sloptor.authored);

		expect(authored.branches["1"]).toStrictEqual({
			construct: "LogicalExpression",
			location: { end: { column: 22, line: 2 }, start: { column: 8, line: 2 } },
			locations: [
				{ end: { column: 13, line: 2 }, start: { column: 8, line: 2 } },
				{ end: { column: 22, line: 2 }, start: { column: 17, line: 2 } },
			],
			type: "nullish",
		});
		expect(result.statements[0]).toStrictEqual({
			index: 1,
			location: fromAny<Utf16Span, unknown>({
				beginColumn: 2,
				beginLine: 4,
				endColumn: 19,
				endLine: 8,
			}),
		});
		expect(result.functions[0]).toMatchObject({
			name: "nullish",
			bodyFirstColumn: 2,
			bodyFirstLine: 4,
			index: 1,
		});
		expect(result.markProbes[0]).toStrictEqual({
			armIndex: 2,
			branchIndex: 1,
			column: 21,
			kind: "after",
			line: 6,
		});
	});

	it("should wrap the condition of an elseif that starts an authored statement", ({ expect }) => {
		expect.assertions(2);

		const source = "if (a) {\n\tb();\n} else if (c) {\n\td();\n}\n";
		const luau = "if a then\n\tb()\nelseif c then\n\td()\nend\n";
		const map = buildSourceMap({
			file: "out.luau",
			segments: [
				{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 1 },
				{ generatedColumn: 0, generatedLine: 2, sourceColumn: 1, sourceLine: 2 },
				{ generatedColumn: 0, generatedLine: 3, sourceColumn: 7, sourceLine: 3 },
				{ generatedColumn: 0, generatedLine: 4, sourceColumn: 1, sourceLine: 4 },
			],
			source: "in.ts",
		});
		const { result } = plan({ luau, map, source });

		expect(result.statementWraps).toStrictEqual([
			{ exprLocation: luauSpan(3, [8, 9]), index: 3 },
		]);
		expect(result.statements.map((statement) => statement.index)).toStrictEqual([1, 2, 4]);
	});

	it("should describe no ignored decision and no ignored arm", ({ expect }) => {
		expect.assertions(1);

		const source = [
			"// cov ignore next",
			"x = a ?? b;",
			"// cov ignore else",
			"if (c) {",
			"\td();",
			"} else {",
			"\te();",
			"}",
			"",
		].join("\n");
		const luau = "x = a\nif c then\n\td()\nelse\n\te()\nend\n";
		const map = buildSourceMap({
			file: "out.luau",
			segments: [
				{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 2 },
				{ generatedColumn: 0, generatedLine: 2, sourceColumn: 0, sourceLine: 4 },
				{ generatedColumn: 0, generatedLine: 3, sourceColumn: 1, sourceLine: 5 },
				{ generatedColumn: 0, generatedLine: 5, sourceColumn: 1, sourceLine: 7 },
			],
			source: "in.ts",
		});
		const { authored } = plan({ luau, map, source });

		expect(authored.branches).toStrictEqual({
			1: {
				construct: "IfStatement",
				location: { end: { column: 1, line: 8 }, start: { column: 0, line: 4 } },
				locations: [{ end: { column: 1, line: 6 }, start: { column: 7, line: 4 } }],
				type: "if",
			},
		});
	});

	it("should describe no decision the Luau does not emit", ({ expect }) => {
		expect.assertions(2);

		const source = "x = a ? b : c;\n";
		const luau = "x = b\n";
		const map = buildSourceMap({
			file: "out.luau",
			segments: [{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 1 }],
			source: "in.ts",
		});
		const { authored, issues } = plan({ luau, map, source });

		expect(issues).toHaveLength(1);
		expect(authored.branches).toStrictEqual({});
	});

	it("should name a function that has no binding anonymous", ({ expect }) => {
		expect.assertions(2);

		const source = "run(() => {\n\tgo();\n});\n";
		const luau = "run(function()\n\tgo()\nend)\n";
		const map = buildSourceMap({
			file: "out.luau",
			segments: [
				{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 1 },
				{ generatedColumn: 4, generatedLine: 1, sourceColumn: 4, sourceLine: 1 },
				{ generatedColumn: 0, generatedLine: 2, sourceColumn: 1, sourceLine: 2 },
			],
			source: "in.ts",
		});
		const { authored, result } = plan({ luau, map, source });

		expect(authored.functions["1"]!.name).toBe("(anonymous)");
		expect(result.functions[0]!.name).toBe("(anonymous)");
	});

	it("should report a decision the Luau cannot count at its operator, with statements in order", ({
		expect,
	}) => {
		expect.assertions(1);

		const map = buildSourceMap({
			file: "out.luau",
			segments: [1, 2, 3, 4, 5, 6].map((generatedLine) => {
				return { generatedColumn: 0, generatedLine, sourceColumn: 0, sourceLine: 1 };
			}),
			source: "in.ts",
		});
		const luau = [
			"local _condition = h.f",
			"local _value = h.f",
			"if _value then",
			"\t_condition = g()",
			"end",
			"h.f = _condition",
			"",
		].join("\n");

		expect(plan({ luau, map, source: "h.f &&= g();\nerror();\n" }).issues).toStrictEqual([
			{
				column: 5,
				construct: "AssignmentExpression",
				line: 1,
				path: "src/authored.ts",
				reason: "the emitted Luau reads the target again and stores on both paths",
			},
			{
				column: 1,
				construct: "ExpressionStatement",
				line: 2,
				path: "src/authored.ts",
				reason: "no emitted Luau statement starts it",
			},
		]);
	});

	it("should report an unmeasurable item at its 1-based source position", ({ expect }) => {
		expect.assertions(1);

		expect(plan(AUTHORED_FIXTURES.sloptor.erased).issues).toStrictEqual([
			{
				column: 8,
				construct: "VariableDeclarator",
				line: 2,
				path: "src/authored.ts",
				reason: "no emitted Luau statement starts it",
			},
		]);
	});
});

function luauSpan(line: number, [begin, end] = [1, 2]): Utf16Span {
	return fromAny<Utf16Span, unknown>({
		beginColumn: begin,
		beginLine: line,
		endColumn: end,
		endLine: line,
	});
}
