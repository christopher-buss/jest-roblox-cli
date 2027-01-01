import { assert, describe, it } from "vitest";

import { numberNode } from "#test/helpers/unit/cst";
import { cstTree, printTree } from "#test/helpers/unit/trees";
import type { CstLocal, CstRoot, CstStat } from "../cst.ts";
import { createTreeEdits } from "./tree-edits.ts";

const SOURCE = "local a = 1\nlocal b = 2\n";

function localAt(root: CstRoot, at: number): CstLocal {
	const statement = root.body.body[at];
	assert(statement?.type === "Local");
	return statement;
}

describe(createTreeEdits, () => {
	it("should give the same tree when it holds no edit", ({ expect }) => {
		expect.assertions(2);

		const tree = cstTree(SOURCE);
		const { nodeFor, root } = createTreeEdits().apply(tree);

		expect(root).toBe(tree);
		expect(nodeFor(tree.body)).toBe(tree.body);
	});

	it("should replace a node, leave the last tree as it was, and share the rest", ({ expect }) => {
		expect.assertions(5);

		const tree = cstTree(SOURCE);
		const first = localAt(tree, 0);
		const second = localAt(tree, 1);
		const edits = createTreeEdits();
		const replacement = numberNode();
		edits.replace(second.values[0]!.node, {
			...replacement,
			token: { ...replacement.token, text: "3" },
		});
		const { nodeFor, root } = edits.apply(tree);

		expect(printTree(root)).toBe("local a = 1\nlocal b = 3");
		expect(printTree(tree)).toBe(SOURCE);
		expect(localAt(root, 0)).toBe(first);
		expect(nodeFor(second)).toBe(localAt(root, 1));
		expect(localAt(root, 1).variables).toBe(second.variables);
	});

	it("should change the slots of a token from more than one edit", ({ expect }) => {
		expect.assertions(3);

		const tree = cstTree(SOURCE);
		const { name } = localAt(tree, 0).variables[0]!.node;
		const edits = createTreeEdits();
		edits.replaceToken(name, { text: "c" });
		edits.replaceToken(name, { trailing: [] });
		const { root } = edits.apply(tree);

		expect(printTree(root)).toBe("local c= 1\nlocal b = 2\n");
		expect(printTree(tree)).toBe(SOURCE);
		expect(localAt(root, 0).variables[0]!.node.name.origin).toStrictEqual(name.origin);
	});

	it("should apply the edits inside a child that a replacement keeps", ({ expect }) => {
		expect.assertions(3);

		const tree = cstTree(SOURCE);
		const [first, second] = [localAt(tree, 0), localAt(tree, 1)];
		const edits = createTreeEdits();
		const statements: ReadonlyArray<CstStat> = [second, first];
		const body = { ...tree.body, body: statements };
		edits.replace(tree.body, body);
		edits.replaceToken(first.variables[0]!.node.name, { text: "c" });
		const { nodeFor, root } = edits.apply(tree);

		expect(printTree(root)).toBe("local b = 2\nlocal c = 1\n");
		expect(nodeFor(tree.body)).toBe(root.body);
		expect(nodeFor(body)).toBe(root.body);
	});

	it("should change a token between two entries of a list and keep the entries beside it", ({
		expect,
	}) => {
		expect.assertions(3);

		const tree = cstTree("type T = A | B\nlocal x = f(1, 2)\n");
		const call = localAt(tree, 1).values[0]!.node;
		assert(call.type === "Call");
		const edits = createTreeEdits();
		edits.replaceToken(call.arguments[0]!.separator!, { trailing: [] });
		const { nodeFor, root } = edits.apply(tree);

		expect(printTree(root)).toBe("type T = A | B\nlocal x = f(1,2)\n");
		expect(nodeFor(call).arguments[0]!.node).toBe(call.arguments[0]!.node);
		expect(nodeFor(call).arguments[1]).toBe(call.arguments[1]);
	});

	it("should refuse a second edit of one node or of one slot of a token", ({ expect }) => {
		expect.assertions(2);

		const tree = cstTree(SOURCE);
		const { name } = localAt(tree, 0).variables[0]!.node;
		const edits = createTreeEdits();
		edits.replace(tree.body, { ...tree.body });
		edits.replaceToken(name, { text: "c" });

		expect(() => {
			edits.replace(tree.body, { ...tree.body });
		}).toThrow("the Block already has a replacement");
		expect(() => {
			edits.replaceToken(name, { leading: [], text: "d" });
		}).toThrow('the text of "a" already has an edit');
	});
});
