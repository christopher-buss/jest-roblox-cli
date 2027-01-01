import { fromPartial } from "@total-typescript/shoehorn";

import assert from "node:assert/strict";
import { describe, expectTypeOf, it } from "vitest";

import type { LuauSpan } from "../ast-types.ts";
import type {
	Built,
	CstCall,
	CstExpr,
	CstNode,
	CstNodeKind,
	CstNumber,
	CstStat,
	CstValue,
	Token,
	Writable,
} from "./cst.ts";
import { forEachToken, graft, walkCst, wouldJoin, writable } from "./cst.ts";

describe("CST interface", () => {
	it("should retain exhaustive kinds and optional token origins", () => {
		expectTypeOf<CstNode["type"]>().toEqualTypeOf<CstNodeKind>();
		expectTypeOf<Extract<CstExpr, { type: "Number" }>>().toEqualTypeOf<CstNumber>();
		expectTypeOf<Token["origin"]>().toEqualTypeOf<LuauSpan | undefined>();
		expectTypeOf(forEachToken).toEqualTypeOf<
			(value: CstValue, visit: (token: Token) => void) => void
		>();
		expectTypeOf(walkCst).returns.toEqualTypeOf<void>();
		expectTypeOf(wouldJoin).toEqualTypeOf<(previous: string, next: string) => boolean>();
	});

	it("should refuse a write to a finished tree without the counted function", () => {
		const call = fromPartial<CstCall>({});
		const token = fromPartial<Token>({});

		// @ts-expect-error -- a finished slot is read-only
		call.callee = call;
		// @ts-expect-error -- a finished token is read-only
		token.text = "x";

		expectTypeOf(call.arguments).not.toHaveProperty("push");

		expectTypeOf<Token>().not.toExtend<Built<Token>>();
		expectTypeOf<Token>().not.toExtend<Writable<Token>>();

		writable(call).callee = call;
		writable(token).text = "x";
		writable(call.arguments).push({ node: call });

		// @ts-expect-error -- the child of a writable node stays finished
		writable(call).open!.text = "(";
	});

	it("should let code write a built subtree and read it as a finished tree", () => {
		const call = fromPartial<CstCall>({});
		const built = fromPartial<Built<CstCall>>({});
		const statement = fromPartial<Built<CstStat> | undefined>({});

		built.open!.text = "(";
		built.arguments = [];
		built.open!.leading = call.open!.leading;

		expectTypeOf(built.open!.leading).not.toHaveProperty("push");

		// @ts-expect-error -- a finished child needs a graft
		built.callee = call;

		expectTypeOf(built).toExtend<CstCall>();

		assert(statement!.type === "Local");

		expectTypeOf(statement.variables[0]!.node.name).toEqualTypeOf<Built<Token>>();
	});

	it("should graft a finished child and give no write access to it", () => {
		const call = fromPartial<CstCall>({});
		const grafted = graft(fromPartial<Built<CstCall>>({}), { callee: call });
		grafted.open!.text = "(";

		// @ts-expect-error -- the grafted child is finished
		grafted.callee.location = call.location;

		const twice = graft(grafted, { arguments: [{ node: call }] });
		twice.close!.text = ")";

		// @ts-expect-error -- an earlier graft stays finished
		twice.callee.location = call.location;
		// @ts-expect-error -- the entry of a grafted list is finished
		twice.arguments[0]!.node = call;

		expectTypeOf(twice).toExtend<CstCall>();
	});
});
