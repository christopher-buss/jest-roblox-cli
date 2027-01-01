import { assert, describe, it } from "vitest";

import { numberNode } from "#test/helpers/unit/cst";
import { cstTree } from "#test/helpers/unit/trees";
import { buildNextTree } from "./next-tree.ts";

describe(buildNextTree, () => {
	it("should refuse to look up a node that another kind replaced", ({ expect }) => {
		expect.assertions(2);

		const tree = cstTree("return 1\n");
		const [statement] = tree.body.body;
		assert(statement!.type === "Return");
		const { node } = statement.values[0]!;
		const { nodeFor } = buildNextTree(tree, {
			nodes: new Map([[node, { ...numberNode(), type: "Nil" }]]),
			tokens: new Map(),
		});

		expect(() => nodeFor(node)).toThrow("a Nil took the place of the Number");
		expect(nodeFor(statement)).not.toBe(statement);
	});
});
