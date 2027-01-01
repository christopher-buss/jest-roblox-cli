import assert from "node:assert/strict";

import type { CstNode, Token } from "../cst.ts";
import { buildNextTree, type NextTree } from "./next-tree.ts";

/** The text and the trivia of a token that an edit changes. */
export type TokenSlots = Partial<Pick<Token, "leading" | "text" | "trailing">>;

/**
 * The edits of one tree that nothing prints before the next step reads it. The
 * tree itself does not change. A second edit of one node, or of one slot of a
 * token, is a conflict.
 */
export interface TreeEdits {
	/** Make the next tree of a tree or a subtree from the edits so far. */
	apply: <Root extends CstNode>(root: Root) => NextTree<Root>;
	/**
	 * Put a node in the place of another one. It gets no trivia from the
	 * node that it replaces. It can hold children of that node, with their
	 * own edits, but not the node itself.
	 */
	replace: (target: CstNode, replacement: CstNode) => void;
	/** Change the text or the trivia of a token, and keep its origin. */
	replaceToken: (target: Token, slots: TokenSlots) => void;
}

/**
 * Collect the edits of one tree that the next step reads without a print.
 *
 * @returns A ledger with no edit.
 */
export function createTreeEdits(): TreeEdits {
	const nodes = new Map<CstNode, CstNode>();
	const slotsByToken = new Map<Token, TokenSlots>();
	return {
		apply: (root) => {
			const tokens = new Map(
				Array.from(slotsByToken, ([token, slots]) => [token, { ...token, ...slots }]),
			);
			return buildNextTree(root, { nodes, tokens });
		},
		replace: (target, replacement) => {
			assert(!nodes.has(target), `the ${target.type} already has a replacement`);
			nodes.set(target, replacement);
		},
		replaceToken: (target, slots) => {
			const earlier = slotsByToken.get(target) ?? {};
			for (const slot of Object.keys(slots)) {
				assert(!(slot in earlier), `the ${slot} of "${target.text}" already has an edit`);
			}

			slotsByToken.set(target, { ...earlier, ...slots });
		},
	};
}
