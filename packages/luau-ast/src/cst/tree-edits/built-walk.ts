import assert from "node:assert/strict";

import type { Built, CstNode, TokenBounds } from "../cst.ts";
import { forEachCstNode, tokenBounds } from "../cst.ts";
import { ownTree } from "../write.ts";

/**
 * The first and last token of a subtree that the caller built, to write.
 *
 * @param node - The built subtree.
 * @returns Its outermost tokens.
 * @throws When the subtree has no tokens.
 */
export function builtTokenBounds(node: Built<CstNode>): Built<TokenBounds> {
	const bounds = tokenBounds(node);
	assert(bounds !== undefined, "a built subtree has tokens");
	return ownTree(bounds);
}

/**
 * Visit every node of a subtree that the caller built, to write, each before
 * its children.
 *
 * @param root - The built subtree.
 * @param visit - Called on each node.
 */
export function forEachBuiltNode(
	root: Built<CstNode>,
	visit: (node: Built<CstNode>) => void,
): void {
	forEachCstNode(root, (node) => {
		visit(ownTree(node));
	});
}
