import type { AstExpr } from "@isentinel/luau-ast/ast";
import type { Node } from "@oxc-project/types";
import { fromPartial } from "@total-typescript/shoehorn";

import { parseSync } from "oxc-parser";
import { describe, it } from "vitest";

import { linkContextOf, placedIn, statIfs } from "#test/helpers/unit/link-context.ts";
import { parseLuau } from "#test/helpers/unit/luau-parse.ts";
import type { PlanNode } from "../../plan/plan-node.ts";
import type { Candidate, PlacedStatement } from "../candidates.ts";
import type { GuardTest } from "../luau-shapes.ts";
import type { BranchOfKind, RequestOf } from "../plan-types.ts";
import { linkChain } from "./chain.ts";
import type { LinkContext } from "./context.ts";

const OWNER = fromPartial<PlanNode>({ kind: "statement" });

type ChainBranch = BranchOfKind<"binary-expr" | "nullish">;

function chainOf(source: string): { branch: ChainBranch; operands: Array<Node> } {
	const [statement] = parseSync("source.ts", source).program.body;
	if (
		statement?.type !== "ExpressionStatement" ||
		statement.expression.type !== "AssignmentExpression"
	) {
		throw new Error("no assignment");
	}

	const node = statement.expression.right;
	if (node.type !== "LogicalExpression") {
		throw new Error("no chain");
	}

	const operands =
		node.left.type === "LogicalExpression"
			? [node.left.left, node.left.right, node.right]
			: [node.left, node.right];
	const branch = fromPartial<ChainBranch>({
		id: 1,
		arms: operands.map(() => ({ ignored: false, role: "operand" })),
		construct: "LogicalExpression",
		kind: node.operator === "??" ? "nullish" : "binary-expr",
		node,
	});
	return { branch, operands };
}

function link(context: LinkContext, source: string): void {
	const { branch, operands } = chainOf(source);
	for (const [index, operand] of operands.slice(1).entries()) {
		const request = fromPartial<RequestOf<"binary-expr" | "nullish">>({
			branch,
			node: operand,
			owner: OWNER,
			step: index + 1,
		});
		linkChain(request, context);
	}
}

function flattenAnd(value: AstExpr | undefined): Array<AstExpr> {
	if (value?.type === "AstExprBinary") {
		return [...flattenAnd(value.left), value.right];
	}

	return value === undefined ? [] : [value];
}

function andOperands(expression: string): Array<AstExpr> {
	const [statement] = parseLuau(`x = ${expression}\n`).body;
	return flattenAnd(statement?.type === "AstStatAssign" ? statement.values[0] : undefined);
}

function chainIn(
	value: AstExpr | undefined,
): Extract<AstExpr, { type: "AstExprBinary" }> | undefined {
	if (value?.type === "AstExprBinary") {
		return value;
	}

	return value?.type === "AstExprCall" ? chainIn(value.args[0]) : undefined;
}

function guardIn(condition: AstExpr): GuardTest {
	const isNegated = condition.type === "AstExprUnary";
	const local = isNegated ? condition.expr : condition;
	const subject = local.type === "AstExprLocal" ? local.local.name : "";
	return { isNegated, subject, test: "truthy" };
}

function candidateOf(entry: PlacedStatement): Array<Candidate> {
	const { statement } = entry;
	if (statement.type === "AstStatIf") {
		const { thenbody } = statement;
		const guard = guardIn(statement.condition);
		return [
			{ guard, kind: "stat-if", placed: entry, statement },
			...placedIn(thenbody, OWNER).flatMap(candidateOf),
		];
	}

	const isValued = statement.type === "AstStatAssign" || statement.type === "AstStatLocal";
	const chain = chainIn(isValued ? statement.values[0] : undefined);
	return chain === undefined
		? []
		: [
				{
					kind: "chain",
					op: chain.op === "Or" ? "Or" : "And",
					operands: flattenAnd(chain),
					placed: entry,
				},
			];
}

function streamsOf(luau: string): Map<PlanNode, Array<Candidate>> {
	return new Map([[OWNER, placedIn(parseLuau(luau), OWNER).flatMap(candidateOf)]]);
}

function lowered(luau: string, guard: GuardTest): LinkContext {
	const candidates = statIfs(placedIn(parseLuau(luau), OWNER), [undefined, guard]);
	return linkContextOf({ streams: new Map([[OWNER, candidates]]) });
}

describe(linkChain, () => {
	it("should wrap each operand of a chain the Luau keeps as one expression", ({ expect }) => {
		expect.assertions(2);

		const chain = fromPartial<Candidate>({
			kind: "chain",
			op: "And",
			operands: andOperands("a and b and c"),
		});
		const context = linkContextOf({ streams: new Map([[OWNER, [chain]]]) });

		link(context, "x = a && b && c;");

		expect(context.out.wrapProbes.map(({ armIndex }) => armIndex)).toStrictEqual([1, 2, 3]);
		expect(context.out.branches).toHaveLength(1);
	});

	it("should wrap an || chain only where the Luau keeps it as an or", ({ expect }) => {
		expect.assertions(1);

		const operands = andOperands("a and b");
		const and = fromPartial<Candidate>({ kind: "chain", op: "And", operands });
		const or = fromPartial<Candidate>({ kind: "chain", op: "Or", operands });
		const statement = parseLuau("return a\n").body[0]!;
		const short = fromPartial<Candidate>({
			kind: "chain",
			op: "Or",
			operands: [],
			placed: { statement },
		});
		const context = linkContextOf({ streams: new Map([[OWNER, [and, short, or]]]) });

		link(context, "x = a || b;");

		expect([context.cursors.get(OWNER), context.out.wrapProbes.length]).toStrictEqual([3, 2]);
	});

	it("should count a lowered || at its first operand and the block that runs the second", ({
		expect,
	}) => {
		expect.assertions(2);

		const context = lowered("local _v = a\nif not _v then\n\t_v = b\nend\n", {
			isNegated: true,
			subject: "_v",
			test: "truthy",
		});

		link(context, "x = a || b;");

		expect(context.out.wrapProbes[0]!.exprLocation).toMatchObject({
			beginColumn: 12,
			beginLine: 1,
		});
		expect(context.out.branches[0]!.arms[1]).toMatchObject({ bodyFirstLine: 3 });
	});

	it("should count a lowered ?? where each operand leaves the check and after its last assignment", ({
		expect,
	}) => {
		expect.assertions(2);

		const context = lowered("local _v = a\nif _v == nil then\n\t_v = b\nend\n", {
			isNegated: false,
			subject: "_v",
			test: "nil",
		});

		link(context, "x = a ?? b;");

		expect(context.out.implicitElseProbes).toHaveLength(1);
		expect(context.out.markProbes).toStrictEqual([
			{ armIndex: 2, branchIndex: 1, column: 8, kind: "after", line: 3 },
		]);
	});

	it.for([
		["&&", false, ""],
		["||", true, "not "],
	] as const)(
		"should follow a lowered %s chain through the checks of its own local",
		([operator, isNegated, not], { expect }) => {
			expect.assertions(3);

			const luau = [
				"local _v = a",
				`if ${not}_v then`,
				"\t_v = b",
				"end",
				`if ${not}_w then`,
				"end",
				`if ${not}_v then`,
				"\t_v = c",
				"end",
				"",
			].join("\n");
			const local = { isNegated, subject: "_v", test: "truthy" } satisfies GuardTest;
			const other = { isNegated, subject: "_w", test: "truthy" } satisfies GuardTest;

			const candidates = statIfs(placedIn(parseLuau(luau), OWNER), [
				undefined,
				local,
				other,
				local,
			]);
			const context = linkContextOf({ streams: new Map([[OWNER, candidates]]) });

			link(context, `x = a ${operator} b ${operator} c;`);

			expect(context.issues).toStrictEqual([]);
			expect(context.out.wrapProbes).toHaveLength(1);
			expect(
				context.out.branches[0]!.arms.map(({ bodyFirstLine }) => bodyFirstLine),
			).toStrictEqual([0, 3, 8]);
		},
	);

	it("should record the first operand of a lowered ?? chain as its entry", ({ expect }) => {
		expect.assertions(1);

		const luau = [
			"local _v = a",
			"if _v == nil then",
			"\t_v = b",
			"end",
			"if _v == nil then",
			"\t_v = c",
			"end",
			"",
		].join("\n");
		const guard = { isNegated: false, subject: "_v", test: "nil" } satisfies GuardTest;
		const candidates = statIfs(placedIn(parseLuau(luau), OWNER), [undefined, guard, guard]);
		const context = linkContextOf({ streams: new Map([[OWNER, candidates]]) });

		link(context, "x = a ?? b ?? c;");

		expect(context.entries.map(({ entry }) => entry!.type)).toStrictEqual(["AstExprGlobal"]);
	});

	it.for([
		["a guard that never follows", "local _v = a and b\n"],
		["a value that only holds the chain", "local _v = f(a and b)\nif _v then\n\t_v = c\nend\n"],
		["a guard on another local", "local _v = a and b\nif _w then\n\t_v = c\nend\n"],
	] as const)("should refuse a chain split before %s", ([, luau], { expect }) => {
		expect.assertions(1);

		const streams = streamsOf(luau);
		const context = linkContextOf({ streams });

		link(context, "x = a && b && c;");

		expect(context.issues.map(({ reason }) => reason)).toStrictEqual([
			"no emitted Luau decision evaluates this operand",
		]);
	});

	it("should count the operand that gives the result of a ?? chain the Luau writes as one or", ({
		expect,
	}) => {
		expect.assertions(4);

		const streams = streamsOf("local _v = a and b\nlocal _w = a or b or c\n");
		const context = linkContextOf({ streams });

		link(context, "x = a ?? b ?? c;");

		expect(context.issues).toStrictEqual([]);
		expect(context.out.caseWraps.map(({ armIndex }) => armIndex)).toStrictEqual([1, 2]);
		expect(context.out.wrapProbes.map(({ armIndex }) => armIndex)).toStrictEqual([3]);
		expect(context.entries.map(({ entry }) => entry!.type)).toStrictEqual(["AstExprGlobal"]);
	});

	it("should refuse a ?? chain whose or holds only its first operands", ({ expect }) => {
		expect.assertions(2);

		const context = linkContextOf({ streams: streamsOf("local _v = a or b\n") });

		link(context, "x = a ?? b ?? c;");

		expect(context.issues.map(({ reason }) => reason)).toStrictEqual([
			"no emitted Luau decision evaluates this operand",
		]);
		expect(context.cursors.get(OWNER)).toBeUndefined();
	});

	it("should skip a chain with more operands than the TypeScript chain", ({ expect }) => {
		expect.assertions(1);

		const streams = streamsOf("local _v = a and b and c\nlocal _w = a and b\n");
		const context = linkContextOf({ streams });

		link(context, "x = a && b;");

		expect(context.cursors.get(OWNER)).toBe(2);
	});

	it("should wrap the operands a guard assigns as one expression", ({ expect }) => {
		expect.assertions(2);

		const luau = "local _v = a\nif _v then\n\t_v = b and c\nend\n";
		const streams = streamsOf(luau);
		const context = linkContextOf({ streams });

		link(context, "x = a && b && c;");

		expect(context.issues).toStrictEqual([]);
		expect(
			context.out.wrapProbes.map(({ exprLocation }) => exprLocation.beginLine),
		).toStrictEqual([1, 3, 3]);
	});

	it("should wrap the operands an || guard assigns as one expression", ({ expect }) => {
		expect.assertions(1);

		const context = linkContextOf({
			streams: streamsOf("local _v = a\nif not _v then\n\t_v = b or c\nend\n"),
		});

		link(context, "x = a || b || c;");

		expect(
			context.out.wrapProbes.map(({ exprLocation }) => exprLocation.beginLine),
		).toStrictEqual([1, 3, 3]);
	});

	it("should leave the chain a guard assigns to no later TypeScript chain", ({ expect }) => {
		expect.assertions(1);

		const luau = [
			"w = m and n",
			"local _v = a",
			"if _v then",
			"\t_v = b and c",
			"end",
			"z = p and q",
			"",
		].join("\n");
		const context = linkContextOf({ streams: streamsOf(luau) });

		link(context, "w = m && n;");
		link(context, `${" ".repeat(20)}x = a && b && c;`);
		link(context, `${" ".repeat(40)}z = p && q;`);

		expect(
			context.out.wrapProbes.map(({ exprLocation }) => exprLocation.beginLine),
		).toStrictEqual([1, 1, 2, 4, 4, 6, 6]);
	});

	it("should count a guard as one operand when it assigns more operands than the chain has left", ({
		expect,
	}) => {
		expect.assertions(2);

		const luau = "local _v = a\nif _v then\n\t_v = b and c\nend\n";
		const streams = streamsOf(luau);
		const context = linkContextOf({ streams });

		link(context, "x = a && b;");

		expect(context.issues).toStrictEqual([]);
		expect(
			context.out.branches[0]!.arms.map(({ bodyFirstLine }) => bodyFirstLine),
		).toStrictEqual([0, 3]);
	});

	it("should report a chain once when no Luau decision evaluates it", ({ expect }) => {
		expect.assertions(1);

		const context = linkContextOf({});

		link(context, "x = a && b && c;");

		expect(context.issues).toStrictEqual([
			{
				construct: "LogicalExpression",
				reason: "no emitted Luau decision evaluates this operand",
				start: 9,
			},
		]);
	});
});
