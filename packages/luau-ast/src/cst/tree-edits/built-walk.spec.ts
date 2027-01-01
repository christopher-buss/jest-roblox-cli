import { describe, it } from "vitest";

import { numberNode, owned } from "#test/helpers/unit/cst";
import { cstTree } from "#test/helpers/unit/trees";
import type { LuauSpan } from "../../ast-types.ts";
import type { CstNode, TokenBounds } from "../cst.ts";
import { builtTokenBounds, forEachBuiltNode } from "./built-walk.ts";

describe(builtTokenBounds, () => {
	it("should give the outermost tokens of a built subtree", ({ expect }) => {
		expect.assertions(1);

		const number = numberNode();
		const bounds = builtTokenBounds(owned(number));

		expect<TokenBounds>(bounds).toStrictEqual({ first: number.token, last: number.token });
	});

	it("should refuse a subtree with no tokens", ({ expect }) => {
		expect.assertions(1);

		const { location } = numberNode();

		expect(() => {
			return builtTokenBounds(owned<CstNode>({ body: [], location, type: "Block" }));
		}).toThrow("a built subtree has tokens");
	});
});

describe(forEachBuiltNode, () => {
	it("should let the caller write each node", ({ expect }) => {
		expect.assertions(1);

		const { location } = numberNode();
		const built = owned<CstNode>(cstTree("local value = 1\nreturn value\n"));
		forEachBuiltNode(built, (node) => {
			node.location = location;
		});
		const locations = new Set<LuauSpan>();
		forEachBuiltNode(built, (node) => {
			locations.add(node.location);
		});

		expect([...locations]).toStrictEqual([location]);
	});
});
