import type { AstStatBlock } from "@isentinel/luau-ast/ast";
import { fromPartial } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { parseLuau } from "#test/helpers/unit/luau-parse.ts";
import type { PlanNode } from "../plan/plan-node.ts";
import type { Candidate, PlacedStatement } from "./candidates.ts";
import { candidateStreams, guardedIf } from "./candidates.ts";

const FIRST = fromPartial<PlanNode>({ kind: "statement" });
const SECOND = fromPartial<PlanNode>({ kind: "statement" });

function placedIn(block: AstStatBlock, target: PlanNode): Array<PlacedStatement> {
	return block.body.map((statement, index) => {
		return { block, index, statement, target };
	});
}

function kinds(candidates: ReadonlyArray<Candidate> | undefined = []): Array<string> {
	return candidates.map((candidate) => {
		return candidate.kind === "chain"
			? `${candidate.op}/${String(candidate.operands.length)}`
			: `${candidate.kind}@${String(candidate.placed.index)}`;
	});
}

function candidatesOf(luau: string): Array<Candidate> {
	return candidateStreams(placedIn(parseLuau(luau), FIRST)).get(FIRST) ?? [];
}

describe("candidates", () => {
	describe(candidateStreams, () => {
		it("should list the decisions of each owner in evaluation order", ({ expect }) => {
			expect.assertions(3);

			const block = parseLuau(
				"local v = if a then (b and c) else d\nif p or q or r then end\nrepeat until true\n",
			);
			const streams = candidateStreams([
				...placedIn(block, FIRST).slice(0, 2),
				...placedIn(block, SECOND).slice(2),
			]);

			expect(kinds(streams.get(FIRST))).toStrictEqual([
				"expr-if@0",
				"And/2",
				"Or/3",
				"stat-if@1",
			]);
			expect(kinds(streams.get(SECOND))).toStrictEqual(["repeat@2"]);
			expect(streams.size).toBe(2);
		});

		it("should find decisions inside every expression a statement evaluates", ({ expect }) => {
			expect.assertions(1);

			const luau = [
				"x = a + (b and c)",
				"x += f(d or e)",
				"g()[h and i] = (not (j or k) :: any)",
				"local t = { [l and m] = n or o, `{p and q}` }",
				"for i = r and 1, s or 2, u and 1 do end",
				"for _ in v or w do end",
				"while y and z do end",
				"for i = 1, 2 do end",
				"print(a and b)",
				"do end",
				"x = (a and b).c",
				"x = (if a then f else g)<<number>>",
				"return f<<number>>(a or b), c.d",
			].join("\n");

			expect(kinds(candidatesOf(luau))).toStrictEqual([
				"And/2",
				"Or/2",
				"And/2",
				"Or/2",
				"And/2",
				"Or/2",
				"And/2",
				"And/2",
				"Or/2",
				"And/2",
				"Or/2",
				"And/2",
				"And/2",
				"And/2",
				"expr-if@11",
				"Or/2",
			]);
		});

		it("should list a chain after the decisions of its first operand and before the rest", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(kinds(candidatesOf("x = (a and b) or (c and d) or (e and f)\n"))).toStrictEqual([
				"And/2",
				"Or/3",
				"And/2",
				"And/2",
			]);
		});

		it("should skip the truthiness check a compiler emits for one local", ({ expect }) => {
			expect.assertions(2);

			const [check] = candidatesOf(
				'local x\nif x ~= 0 and x == x and x ~= "" and x then end\n',
			);

			expect(kinds([check].filter((candidate) => candidate !== undefined))).toStrictEqual([
				"stat-if@1",
			]);
			expect(check).toMatchObject({
				guard: { isNegated: false, subject: "x", test: "truthy" },
			});
		});
	});

	describe(guardedIf, () => {
		it("should select an if with no else whose guard tests what is wanted", ({ expect }) => {
			expect.assertions(6);

			const [nil, negated, withElse, plain] = candidatesOf(
				"local x, y\nif x == nil then end\nif not y then end\nif x then else end\nif f() then end\n",
			).filter((candidate) => candidate.kind === "stat-if");

			expect(guardedIf(nil!, { subject: "x", test: "nil" })!.guard.subject).toBe("x");
			expect(guardedIf(nil!, { subject: "y", test: "nil" })).toBeUndefined();
			expect(guardedIf(negated!, { isNegated: true, test: "truthy" })!.guard.subject).toBe(
				"y",
			);
			expect(guardedIf(negated!, { isNegated: false, test: "truthy" })).toBeUndefined();
			expect(guardedIf(withElse!, { test: "truthy" })).toBeUndefined();
			expect(guardedIf(plain!, { test: "truthy" })).toBeUndefined();
		});

		it("should select no candidate that is not an if", ({ expect }) => {
			expect.assertions(1);

			const [repeat] = candidatesOf("repeat until true\n");

			expect(guardedIf(repeat!, { test: "truthy" })).toBeUndefined();
		});
	});
});
