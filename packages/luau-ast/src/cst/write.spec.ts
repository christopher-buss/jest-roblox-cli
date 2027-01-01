import { describe, it } from "vitest";

import type { CstGroup, CstNumber } from "./nodes/expression-types.ts";
import type { Token } from "./token/token.ts";
import { graft, ownTree, writable } from "./write.ts";

const LOCATION = { beginColumn: 1, beginLine: 1, endColumn: 2, endLine: 1 };

function token(text: string): Token {
	return { leading: [], text, trailing: [] };
}

function numberNode(text: string): CstNumber {
	return { location: LOCATION, token: token(text), type: "Number" };
}

describe(writable, () => {
	it("should give the same token, so a write reaches the tree", ({ expect }) => {
		expect.assertions(2);

		const finished = token("old");
		const view = writable(finished);
		view.text = "new";

		expect<Token>(view).toBe(finished);
		expect(finished.text).toBe("new");
	});

	it("should give the same list", ({ expect }) => {
		expect.assertions(1);

		const finished: ReadonlyArray<Token> = [token("a")];
		writable(finished).push(token("b"));

		expect(finished.map(({ text }) => text)).toStrictEqual(["a", "b"]);
	});
});

describe(graft, () => {
	it("should put each finished child into its slot of the same node", ({ expect }) => {
		expect.assertions(3);

		const child = numberNode("2");
		const open = token("[");
		const group = ownTree<CstGroup>({
			close: token(")"),
			expr: numberNode("1"),
			location: LOCATION,
			open: token("("),
			type: "Group",
		});
		const grafted = graft(group, { expr: child, open });

		expect<CstGroup>(grafted).toBe(group);
		expect(grafted.expr).toBe(child);
		expect(grafted.open).toBe(open);
	});
});

describe(ownTree, () => {
	it("should give the same tree with writable slots", ({ expect }) => {
		expect.assertions(2);

		const made = numberNode("1");
		const owned = ownTree(made);
		owned.token.text = "2";

		expect<CstNumber>(owned).toBe(made);
		expect(made.token.text).toBe("2");
	});
});
