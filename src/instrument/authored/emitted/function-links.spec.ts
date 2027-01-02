import type { AstExprFunction } from "@isentinel/luau-ast/ast";
import { loadLuauParser } from "@isentinel/luau-ast/parser";
import { visitBlock } from "@isentinel/luau-ast/visit";

import { describe, it } from "vitest";

import type { PlanNode } from "../plan/plan-node.ts";
import type { FunctionEncounter } from "./function-links.ts";
import { functionSites, headLink, linkFunctions } from "./function-links.ts";
import type { LuauRange } from "./luau-statements.ts";

const parser = loadLuauParser();

const NO_HEADS = { functionAt: (): PlanNode | undefined => undefined };

function luauFunctions(...source: Array<string>): Array<AstExprFunction> {
	const parsed = parser.parse(`${source.join("\n")}\n`);
	if (!parsed.ok) {
		throw new Error(parsed.errors.join("; "));
	}

	const found: Array<AstExprFunction> = [];
	visitBlock(parsed.root, {
		visitExprFunction: (func) => {
			found.push(func);
			return true;
		},
	});
	return found;
}

function planNode(
	fields: Partial<PlanNode> & Pick<PlanNode, "kind">,
	children: Array<PlanNode> = [],
): PlanNode {
	return {
		id: undefined,
		name: undefined,
		alternate: undefined,
		bodyStart: 0,
		children,
		construct: fields.kind,
		end: 0,
		hasPrologue: false,
		headStart: 0,
		ignored: false,
		isStatic: false,
		parent: undefined,
		start: 0,
		...fields,
	};
}

function encounter(
	func: AstExprFunction,
	{ name, scope }: { name?: string; scope: PlanNode },
): FunctionEncounter {
	const start = { column: func.location.beginColumn, line: func.location.beginLine };
	return { luau: { name, func, start }, scope };
}

describe("function-links", () => {
	describe(headLink, () => {
		it("should look up the head from the function start to where its body starts", ({
			expect,
		}) => {
			expect.assertions(2);

			const [func] = luauFunctions("local f = function(a)", "\treturn a", "end");
			const ranges: Array<LuauRange> = [];
			const linked = planNode({ id: 1, kind: "function" });
			const found = headLink(
				{
					functionAt: (range) => {
						ranges.push(range);
						return linked;
					},
				},
				encounter(func!, { scope: linked }).luau,
			);

			expect(found).toBe(linked);
			expect(ranges).toStrictEqual([
				{ from: { column: 11, line: 1 }, until: { column: 22, line: 1 } },
			]);
		});
	});

	describe(linkFunctions, () => {
		it("should link a function through its head before pairing the rest", ({ expect }) => {
			expect.assertions(2);

			const [mapped, unmapped] = luauFunctions("call(function() end, function() end)");
			const first = planNode({ id: 1, kind: "function" });
			const second = planNode({ id: 2, kind: "function" });
			const scope = planNode({ kind: "statement" }, [first, second]);
			const heads = new Map([[mapped!.location.beginColumn, first]]);
			const links = linkFunctions(
				[encounter(mapped!, { scope }), encounter(unmapped!, { scope })],
				{ functionAt: (range) => heads.get(range.from.column) },
			);

			expect(links.get(mapped!)).toBe(first);
			expect(links.get(unmapped!)).toBe(second);
		});

		it("should pair unmapped functions by a unique name, then by order when counts match", ({
			expect,
		}) => {
			expect.assertions(3);

			const [named, left, right] = luauFunctions(
				"local t = { run = function() end, function() end, function() end }",
			);
			const run = planNode({ id: 1, name: "run", kind: "function" });
			const a = planNode({ id: 2, kind: "function" });
			const b = planNode({ id: 3, kind: "function" });
			const scope = planNode({ kind: "statement" }, [
				a,
				planNode({ kind: "wrapper" }, [run, b]),
			]);
			const links = linkFunctions(
				[
					encounter(named!, { name: "run", scope }),
					encounter(left!, { scope }),
					encounter(right!, { scope }),
				],
				NO_HEADS,
			);

			expect(links.get(named!)).toBe(run);
			expect(links.get(left!)).toBe(a);
			expect(links.get(right!)).toBe(b);
		});

		it("should not pair by a name that several candidates share", ({ expect }) => {
			expect.assertions(1);

			const [run] = luauFunctions("local run = function() end");
			const scope = planNode({ kind: "statement" }, [
				planNode({ id: 1, name: "run", kind: "function" }),
				planNode({ id: 2, name: "run", kind: "function" }),
			]);

			expect(linkFunctions([encounter(run!, { name: "run", scope })], NO_HEADS).size).toBe(0);
		});

		it("should leave functions unpaired when the counts differ", ({ expect }) => {
			expect.assertions(1);

			const [left, right] = luauFunctions("call(function() end, function() end)");
			const scope = planNode({ kind: "statement" }, [planNode({ id: 1, kind: "function" })]);

			expect(
				linkFunctions([encounter(left!, { scope }), encounter(right!, { scope })], NO_HEADS)
					.size,
			).toBe(0);
		});
	});

	describe(functionSites, () => {
		it("should give each linked function with an id its body entry", ({ expect }) => {
			expect.assertions(1);

			const [counted, ignored, scaffolding] = luauFunctions(
				"local a = function()",
				"\tf()",
				"end",
				"local b = function() end",
				"local c = function() end",
			);
			const scope = planNode({ kind: "wrapper" });
			const links = new Map([
				[counted!, planNode({ id: 4, kind: "function" })],
				[ignored!, planNode({ kind: "function" })],
			]);

			expect(
				functionSites(
					[counted!, ignored!, scaffolding!].map((func) => encounter(func, { scope })),
					links,
				),
			).toStrictEqual([
				{ id: 4, bodyFirst: { column: 2, line: 2 }, location: counted!.location },
			]);
		});
	});
});
