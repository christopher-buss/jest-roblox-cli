import { describe, it } from "vitest";

import { emptyPending, pendingResult } from "#test/helpers/unit/coverage-instr-pending.ts";
import { mapAuthoredFile } from "./authored.ts";

const RETURN = { end: { column: 23, line: 2 }, start: { column: 1, line: 2 } };
const FIRST = { end: { column: 9, line: 6 }, start: { column: 1, line: 6 } };
const SECOND = { end: { column: 32, line: 6 }, start: { column: 10, line: 6 } };
const FUNCTION = { end: { column: 1, line: 3 }, start: { column: 0, line: 1 } };
const NULLISH = { end: { column: 22, line: 2 }, start: { column: 8, line: 2 } };
const LEFT = { end: { column: 13, line: 2 }, start: { column: 8, line: 2 } };
const RIGHT = { end: { column: 22, line: 2 }, start: { column: 17, line: 2 } };

function mapFile(hits: { b?: Array<Array<number>>; f?: Array<number>; s: Array<number> }) {
	const pending = emptyPending();
	mapAuthoredFile({
		authored: {
			branches: {
				"1": {
					construct: "LogicalExpression",
					location: NULLISH,
					locations: [LEFT, RIGHT],
					type: "nullish",
				},
			},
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
		sourceMapDirectory: "out",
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

	it("should report each authored decision at its TypeScript arms, zero when unreached", ({
		expect,
	}) => {
		expect.assertions(3);

		const file = mapFile({ b: [[2, 1]], s: [] })!;

		expect(file.branchMap["0"]).toStrictEqual({
			loc: NULLISH,
			locations: [LEFT, RIGHT],
			type: "nullish",
		});
		expect(file.b).toStrictEqual({ "0": [2, 1] });
		expect(mapFile({ s: [] })!.b).toStrictEqual({ "0": [0, 0] });
	});
});
