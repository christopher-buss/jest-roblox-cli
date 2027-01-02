import type { CstNode } from "../cst.ts";
import type { Token } from "../token/token.ts";
import type { Built } from "../write.ts";
import type { Punctuated } from "./expression-types.ts";

/**
 * What a walk enters: a tree or subtree, a token, a list slot and its
 * punctuated entries, or `undefined` for an absent optional slot.
 */
export type CstValue = CstNode | Punctuated<CstNode> | ReadonlyArray<CstValue> | Token | undefined;

/** What a walk of a tree that code builds enters. */
export type BuiltValue =
	| Array<BuiltValue>
	| Built<CstNode>
	| Built<Punctuated<CstNode>>
	| Built<Token>
	| undefined;

/**
 * The first and last token under a node.
 * @template TreeToken - The type of a token of the tree.
 */
export interface TokenBounds<TreeToken extends Token = Token> {
	/** The earliest token in lexical order. */
	first: TreeToken;
	/** The latest token in lexical order. */
	last: TreeToken;
}

/**
 * Hooks for a traversal in lexical slot order.
 * @template TreeNode - The type of a node of the tree.
 * @template TreeToken - The type of a token of the tree.
 */
export interface CstWalker<TreeNode extends CstNode = CstNode, TreeToken extends Token = Token> {
	/** Called after the children of each node `onNode` did not claim. */
	onExit?: (node: TreeNode) => void;
	/**
	 * Called on each node before its children; return `true` to claim the
	 * node and skip them.
	 */
	onNode?: (node: TreeNode) => boolean | undefined;
	/** Called for each token reached in lexical order. */
	onToken?: (token: TreeToken) => void;
	/** Whether to leave one of a node's slots closed. */
	skipSlot?: (node: TreeNode, slot: string) => boolean;
}

/** The hooks of a walk that gives write access. */
export type OwnWalker = CstWalker<Built<CstNode>, Built<Token>>;
