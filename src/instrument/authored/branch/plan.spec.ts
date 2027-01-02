import type { Node } from "@oxc-project/types";
import { fromPartial } from "@total-typescript/shoehorn";

import { parseSync } from "oxc-parser";
import { describe, it } from "vitest";

import { parseTree } from "#test/helpers/unit/ts-tree.ts";
import type { PlanNode } from "../plan/plan-node.ts";
import type { BranchPlan } from "./plan-types.ts";
import { planBranches, unwrapped } from "./plan.ts";

function plan(
	source: string,
	{ ignored = [], owner }: { ignored?: Array<[number, number]>; owner?: PlanNode } = {},
): BranchPlan & { text: (range: { end: number; start: number }) => string } {
	const { childrenOf, program } = parseTree(source);
	return {
		...planBranches({
			childrenOf,
			ignoredRanges: ignored.map(([start, end]) => ({ end, start })),
			program,
			root:
				owner ?? fromPartial<PlanNode>({ children: [], ignored: false, kind: "statement" }),
		}),
		text: ({ end, start }) => source.slice(start, end),
	};
}

function describeBranches(planned: ReturnType<typeof plan>): Array<string> {
	return planned.branches.map((branch) => {
		const arms = branch.arms.map((arm) => {
			return `${arm.ignored ? "!" : ""}${arm.role}(${planned.text(arm)})`;
		});
		return `${String(branch.id)} ${branch.kind} ${arms.join(" ")}`;
	});
}

function describeRequests(planned: ReturnType<typeof plan>): Array<string> {
	return planned.requests.map(({ branch, node, step }) => {
		return `${branch.kind}#${String(step)} ${planned.text(node)}`;
	});
}

function firstWord(line: string): string {
	const space = line.indexOf(" ");
	return space === -1 ? line : line.slice(0, space);
}

function expressionOf(source: string): Node {
	const [statement] = parseSync("source.ts", source).program.body;
	if (statement?.type !== "ExpressionStatement") {
		throw new Error("no expression statement");
	}

	return statement.expression;
}

describe("plan", () => {
	describe(planBranches, () => {
		it("should give an if chain one arm per block and an implicit else only without an else", ({
			expect,
		}) => {
			expect.assertions(1);

			const planned = plan(
				"if (a) { x(); } else if (b) {} else { y(); }\nif (c) {} else if (d) { z(); }",
			);

			expect(describeBranches(planned)).toStrictEqual([
				"1 if then({ x(); }) then({}) else({ y(); })",
				"2 if then({}) then({ z(); }) implicit-else()",
			]);
		});

		it("should ask for each if of a chain after its test", ({ expect }) => {
			expect.assertions(1);

			expect(describeRequests(plan("if (a ?? b) {} else if (c) {}"))).toStrictEqual([
				"nullish#1 b",
				"if#0 if (a ?? b) {} else if (c) {}",
				"if#1 if (c) {}",
			]);
		});

		it("should flatten a chain of one logical operator and keep a different one apart", ({
			expect,
		}) => {
			expect.assertions(2);

			const planned = plan("f((a && b && (c)) || d, e ?? g ?? h);");

			expect(describeBranches(planned)).toStrictEqual([
				"1 binary-expr operand((a && b && (c))) operand(d)",
				"2 binary-expr operand(a) operand(b) operand((c))",
				"3 nullish operand(e) operand(g) operand(h)",
			]);
			expect(describeRequests(planned)).toStrictEqual([
				"binary-expr#1 b",
				"binary-expr#2 (c)",
				"binary-expr#1 d",
				"nullish#1 g",
				"nullish#2 h",
			]);
		});

		it("should give a ternary its two selected expressions after its test", ({ expect }) => {
			expect.assertions(2);

			const planned = plan("x = (a?.b) ? c : d ? e : f;");

			expect(describeBranches(planned)).toStrictEqual([
				"1 cond-expr consequent(c) alternate(d ? e : f)",
				"2 optional nil(a) present(?.b)",
				"3 cond-expr consequent(e) alternate(f)",
			]);
			expect(describeRequests(planned).map(firstWord)).toStrictEqual([
				"optional#0",
				"cond-expr#0",
				"cond-expr#0",
			]);
		});

		it("should give each optional check its nil and present outcomes in evaluation order", ({
			expect,
		}) => {
			expect.assertions(2);

			const planned = plan("holder?.method?.(argument()); list?.[at];");

			expect(describeBranches(planned)).toStrictEqual([
				"1 optional nil(holder) present(?.method)",
				"2 optional nil(holder?.method) present(?.(argument()))",
				"3 optional nil(list) present(?.[at])",
			]);
			expect(describeRequests(planned)).toStrictEqual([
				"optional#0 holder?.method",
				"optional#0 holder?.method?.(argument())",
				"optional#0 list?.[at]",
			]);
		});

		it("should give logical assignments and defaults two outcomes each", ({ expect }) => {
			expect.assertions(2);

			const planned = plan(
				"value ||= f(); holder.field ??= g();\nfunction p({ a = 1 }, b = a) {}\nx = 1 + 2;",
			);

			expect(describeBranches(planned)).toStrictEqual([
				"1 logical-assignment retained(value) assigned(f())",
				"2 logical-assignment retained(holder.field) assigned(g())",
				"3 default-arg supplied(a) default(1)",
				"4 default-arg supplied(b) default(a)",
			]);
			expect(describeRequests(planned).map(firstWord)).toStrictEqual([
				"logical-assignment#0",
				"logical-assignment#0",
				"default-arg#0",
				"default-arg#0",
			]);
		});

		it("should ask for a declaration's initializer before its pattern defaults", ({
			expect,
		}) => {
			expect.assertions(1);

			const planned = plan("const { a = 1 } = b ?? c;");

			expect(describeRequests(planned).map(firstWord)).toStrictEqual([
				"nullish#1",
				"default-arg#0",
			]);
		});

		it("should give a switch one arm per label and one for a written default", ({ expect }) => {
			expect.assertions(2);

			const withDefault = plan(
				'switch (v) { case "a": case "b": x(); break; case c(): default: y(); }',
			);

			expect(describeBranches(withDefault)).toStrictEqual([
				'1 switch case("a") case("b") case(c()) default(default: y();)',
			]);
			expect(describeBranches(plan('switch (v) { case "a": x(); }'))).toStrictEqual([
				'1 switch case("a")',
			]);
		});

		it("should plan each decision nested in another decision once", ({ expect }) => {
			expect.assertions(1);

			const planned = plan(
				[
					"if (a) {} else { b ?? c; }",
					"(d ?? e).f ||= g ?? h;",
					"i[j ?? k] ||= 1;",
					"function l({ m = 1 } = n ?? o) {}",
					"switch (p ?? q) { case r ?? s: t ?? u; }",
					"v[w ?? x];",
				].join("\n"),
			);

			expect(describeBranches(planned)).toStrictEqual([
				"1 if then({}) else({ b ?? c; })",
				"2 nullish operand(b) operand(c)",
				"3 logical-assignment retained((d ?? e).f) assigned(g ?? h)",
				"4 nullish operand(d) operand(e)",
				"5 nullish operand(g) operand(h)",
				"6 logical-assignment retained(i[j ?? k]) assigned(1)",
				"7 nullish operand(j) operand(k)",
				"8 default-arg supplied({ m = 1 }) default(n ?? o)",
				"9 default-arg supplied(m) default(1)",
				"10 nullish operand(n) operand(o)",
				"11 switch case(r ?? s)",
				"12 nullish operand(p) operand(q)",
				"13 nullish operand(r) operand(s)",
				"14 nullish operand(t) operand(u)",
				"15 nullish operand(w) operand(x)",
			]);
		});

		it("should ask for a for loop's update before its test, as the emitted loop runs them", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				describeRequests(plan("for (let i = a ?? 0; i < (n ?? 1); i += s ?? 2) {}")),
			).toStrictEqual(["nullish#1 0", "nullish#1 2", "nullish#1 1"]);
		});

		it("should drop ignored branches and arms but keep asking for them", ({ expect }) => {
			expect.assertions(3);

			const source = "if (a) { x(); } else { y(); }\nz ?? w;";
			const consequent = [7, 15] as [number, number];
			const nullish = [source.indexOf("z"), source.length] as [number, number];
			const planned = plan(source, { ignored: [consequent, nullish] });

			expect(describeBranches(planned)).toStrictEqual([
				"1 if !then({ x(); }) else({ y(); })",
			]);
			expect(planned.requests).toHaveLength(2);
			expect(
				plan("a ?? b;", {
					owner: fromPartial<PlanNode>({
						children: [],
						ignored: true,
						kind: "statement",
					}),
				}).branches,
			).toStrictEqual([]);
		});

		it("should give a decision outside every statement and function to the root", ({
			expect,
		}) => {
			expect.assertions(1);

			const root = fromPartial<PlanNode>({ children: [], ignored: false, kind: "wrapper" });

			expect(
				plan("a ?? b;", { owner: root }).requests.map(({ owner }) => owner),
			).toStrictEqual([root]);
		});
	});

	describe(unwrapped, () => {
		it("should see through parentheses and type assertions", ({ expect }) => {
			expect.assertions(1);

			expect(unwrapped(expressionOf("((a as T)!);"))).toMatchObject({
				name: "a",
				type: "Identifier",
			});
		});

		it("should flatten a chain through satisfies and angle-bracket assertions", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				describeBranches(plan("((a || b) satisfies T) || c;\n(<T>(d || e)) || f;")),
			).toStrictEqual([
				"1 binary-expr operand(a) operand(b) operand(c)",
				"2 binary-expr operand(d) operand(e) operand(f)",
			]);
		});
	});
});
