import type { Utf16Span } from "@isentinel/luau-ast/ast";
import { loadLuauParser } from "@isentinel/luau-ast/parser";
import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { buildSourceMap } from "#test/helpers/source-map.ts";
import { AUTHORED_FIXTURES } from "#test/helpers/unit/authored-fixtures.ts";
import type { CollectorResult } from "../coverage/accumulator.ts";
import { planAuthoredCoverage } from "./authored-coverage.ts";

const parser = loadLuauParser();

const NO_LUAU_COVERAGE: CollectorResult = {
	branches: [],
	functions: [],
	implicitElseProbes: [],
	statements: [],
	statementWraps: [],
	wrapProbes: [],
};

function plan(
	{ luau, map, source }: { luau: string; map: string; source: string },
	luauCoverage: CollectorResult = NO_LUAU_COVERAGE,
): ReturnType<typeof planAuthoredCoverage> {
	const parsed = parser.parse(luau);
	if (!parsed.ok) {
		throw new Error(parsed.errors.join("; "));
	}

	return planAuthoredCoverage({
		luau: parsed.root,
		luauCoverage,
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

	it("should replace Luau statement and function probes and keep Luau branches", ({ expect }) => {
		expect.assertions(4);

		const branch = {
			arms: [{ bodyFirstColumn: 0, bodyFirstLine: 0, location: luauSpan(5) }],
			branchType: "if",
			index: 1,
		};
		const { result } = plan(AUTHORED_FIXTURES.sloptor.authored, {
			...NO_LUAU_COVERAGE,
			branches: [branch],
			statements: [{ index: 1, location: luauSpan(3) }],
		});

		expect(result.branches).toStrictEqual([branch]);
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
		expect(result.statementWraps).toStrictEqual([]);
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
