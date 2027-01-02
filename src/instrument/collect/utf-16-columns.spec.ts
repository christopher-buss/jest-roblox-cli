import type { LuauSpan } from "@isentinel/luau-ast";

import { describe, it } from "vitest";

import type { CollectorResult } from "../coverage/accumulator.ts";
import { toUtf16Columns } from "./utf-16-columns.ts";

type BranchArm = CollectorResult<LuauSpan>["branches"][number]["arms"][number];

function emptyResult(): CollectorResult<LuauSpan> {
	return {
		branches: [],
		caseWraps: [],
		functions: [],
		implicitElseProbes: [],
		markProbes: [],
		statements: [],
		statementWraps: [],
		wrapProbes: [],
	};
}

function span({ beginColumn, endColumn }: { beginColumn: number; endColumn: number }): LuauSpan {
	return { beginColumn, beginLine: 1, endColumn, endLine: 1 };
}

function statementResult(location: LuauSpan): CollectorResult<LuauSpan> {
	return { ...emptyResult(), statements: [{ index: 1, location }] };
}

function branchResult(arm: BranchArm, branchType: string): CollectorResult<LuauSpan> {
	return { ...emptyResult(), branches: [{ arms: [arm], branchType, index: 1 }] };
}

describe("utf16-columns", () => {
	describe(toUtf16Columns, () => {
		it("should leave the columns of an ASCII source alone", ({ expect }) => {
			expect.assertions(1);

			const result = statementResult(span({ beginColumn: 1, endColumn: 12 }));
			const converted = toUtf16Columns(result, "local x = 1\n");

			expect<CollectorResult<LuauSpan>>(converted).toStrictEqual(result);
		});

		it("should convert both columns of a statement span", ({ expect }) => {
			expect.assertions(2);

			const source = 'local a = "\u{221E}" 1\n';
			const converted = toUtf16Columns(
				statementResult(span({ beginColumn: 11, endColumn: 15 })),
				source,
			);
			const { location } = converted.statements[0]!;

			expect<number>(location.beginColumn).toBe(11);
			expect<number>(location.endColumn).toBe(13);
		});

		it("should convert the body position of a function and of a branch arm", ({ expect }) => {
			expect.assertions(3);

			const source = 'local f = function() return "\u{221E}", 1 end\n';
			const converted = toUtf16Columns(
				{
					...branchResult(
						{
							bodyFirstColumn: 36,
							bodyFirstLine: 1,
							location: span({ beginColumn: 29, endColumn: 34 }),
						},
						"if",
					),
					functions: [
						{
							name: "f",
							bodyFirstColumn: 22,
							bodyFirstLine: 1,
							index: 1,
							location: span({ beginColumn: 11, endColumn: 41 }),
						},
					],
				},
				source,
			);

			expect<number>(converted.functions[0]!.location.endColumn).toBe(39);
			expect<number>(converted.branches[0]!.arms[0]!.location.endColumn).toBe(32);
			expect<number>(converted.branches[0]!.arms[0]!.bodyFirstColumn).toBe(34);
		});

		it("should leave the wrap-probe sentinel at zero", ({ expect }) => {
			expect.assertions(1);

			const converted = toUtf16Columns(
				branchResult(
					{
						bodyFirstColumn: 0,
						bodyFirstLine: 0,
						location: span({ beginColumn: 11, endColumn: 15 }),
					},
					"binary-expr",
				),
				'local a = "\u{221E}"\n',
			);

			expect<number>(converted.branches[0]!.arms[0]!.bodyFirstColumn).toBe(0);
		});

		it("should convert implicit-else probe and wrap positions", ({ expect }) => {
			expect.assertions(2);

			const source = 'if x then return "\u{221E}" end\n';
			const converted = toUtf16Columns(
				{
					...emptyResult(),
					implicitElseProbes: [
						{ armIndex: 2, branchIndex: 1, endColumn: 25, endLine: 1 },
					],
					wrapProbes: [
						{
							armIndex: 1,
							branchIndex: 1,
							exprLocation: span({ beginColumn: 18, endColumn: 23 }),
						},
					],
				},
				source,
			);

			expect<number>(converted.implicitElseProbes[0]!.endColumn).toBe(23);
			expect<number>(converted.wrapProbes[0]!.exprLocation.endColumn).toBe(21);
		});

		it("should convert case wrap and mark probe positions", ({ expect }) => {
			expect.assertions(2);

			const converted = toUtf16Columns(
				{
					...emptyResult(),
					caseWraps: [
						{
							armIndex: 1,
							branchIndex: 1,
							exprLocation: span({ beginColumn: 4, endColumn: 14 }),
						},
					],
					markProbes: [{ column: 20, flag: 1, kind: "switch-match", line: 1 }],
				},
				'if v == "\u{221E}" then x() end\n',
			);

			expect<number>(converted.caseWraps[0]!.exprLocation.endColumn).toBe(12);
			expect<number>(converted.markProbes[0]!.column).toBe(18);
		});
	});
});
