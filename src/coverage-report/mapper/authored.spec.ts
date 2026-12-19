import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { emptyPending, pendingResult } from "#test/helpers/unit/coverage-instr-pending.ts";
import { mapAuthoredFile } from "./authored.ts";

const RETURN = { end: { column: 23, line: 2 }, start: { column: 1, line: 2 } };
const FIRST = { end: { column: 9, line: 6 }, start: { column: 1, line: 6 } };
const SECOND = { end: { column: 32, line: 6 }, start: { column: 10, line: 6 } };
const FUNCTION = { end: { column: 1, line: 3 }, start: { column: 0, line: 1 } };

function mapFile(hits: { b?: Array<Array<number>>; f?: Array<number>; s: Array<number> }) {
	const pending = emptyPending();
	mapAuthoredFile({
		authored: {
			functions: { "1": { name: "nullish", location: FUNCTION } },
			statements: {
				"1": { construct: "ReturnStatement", location: RETURN },
				"2": { construct: "ExpressionStatement", location: FIRST },
				"3": { construct: "ReturnStatement", location: SECOND },
			},
		},
		fileCoverage: {
			s: Object.fromEntries(hits.s.map((count, index) => [String(index + 1), count])),
			...(hits.f === undefined
				? {}
				: {
						f: Object.fromEntries(
							hits.f.map((count, index) => [String(index + 1), count]),
						),
					}),
			...(hits.b === undefined
				? {}
				: {
						b: Object.fromEntries(
							hits.b.map((arms, index) => [String(index + 1), arms]),
						),
					}),
		},
		pending,
		resources: {
			coverageMap: fromAny({
				branchMap: {
					"1": {
						locations: [
							{ end: { column: 9, line: 5 }, start: { column: 2, line: 5 } },
							{ end: { column: 9, line: 7 }, start: { column: 2, line: 7 } },
						],
						type: "if",
					},
				},
				statementMap: {},
			}),
			resolvePosition: ({ line }) => {
				return { column: 4, line: line - 2, source: "src/math.ts" };
			},
			sourceMapDirectory: "out",
		},
		sourcePath: "src/math.ts",
	});

	return pendingResult(pending).files["src/math.ts"];
}

describe(mapAuthoredFile, () => {
	it("should report one entry per authored statement, even when two share a line", ({
		expect,
	}) => {
		expect.assertions(2);

		const file = mapFile({ f: [3], s: [3, 1, 0] });

		expect(Object.values(file!.statementMap)).toStrictEqual([RETURN, FIRST, SECOND]);
		expect(Object.values(file!.s)).toStrictEqual([3, 1, 0]);
	});

	it("should report each authored function and zero for one no test reached", ({ expect }) => {
		expect.assertions(2);

		expect(mapFile({ f: [2], s: [] })!.fnMap["0"]).toStrictEqual({
			name: "nullish",
			loc: FUNCTION,
		});
		expect(mapFile({ s: [] })!.f).toStrictEqual({ "0": 0 });
	});

	it("should keep the zero count of an authored statement no test reached", ({ expect }) => {
		expect.assertions(1);

		expect(Object.values(mapFile({ s: [] })!.s)).toStrictEqual([0, 0, 0]);
	});

	it("should map the Luau branches through the source map", ({ expect }) => {
		expect.assertions(1);

		expect(mapFile({ b: [[2, 1]], s: [] })!.b).toStrictEqual({ "0": [2, 1] });
	});
});
