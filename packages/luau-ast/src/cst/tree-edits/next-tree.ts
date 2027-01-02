import assert from "node:assert/strict";

import type { CstNode, CstValue, Punctuated, Token } from "../cst.ts";
import { readSlot, slotsOf } from "../cst.ts";

/**
 * A finished tree with edits applied. It shares each node that no edit
 * touches with the tree that it comes from.
 * @template Root - The type of the root node.
 */
export interface NextTree<Root extends CstNode> {
	/**
	 * Look up what stands for a node of the last tree, or of a replacement.
	 *
	 * @throws When a node of another kind took its place.
	 */
	readonly nodeFor: <Node extends CstNode>(node: Node) => Node;
	/** The root of the new tree. */
	readonly root: Root;
}

interface Replacements {
	readonly nodes: ReadonlyMap<CstNode, CstNode>;
	readonly tokens: ReadonlyMap<Token, Token>;
}

interface Copying extends Replacements {
	readonly copies: Map<CstNode, CstNode>;
}

export function buildNextTree<Root extends CstNode>(
	root: Root,
	replacements: Replacements,
): NextTree<Root> {
	const copies = new Map<CstNode, CstNode>();
	// Stryker disable next-line ConditionalExpression,EqualityOperator: skips work only
	if (replacements.nodes.size + replacements.tokens.size > 0) {
		copyNode(root, { ...replacements, copies });
	}

	function nodeFor<Node extends CstNode>(node: Node): Node {
		const copy = copies.get(node) ?? node;
		assert(isSameKind(copy, node), `a ${copy.type} took the place of the ${node.type}`);
		return copy;
	}

	return { nodeFor, root: nodeFor(root) };
}

function isSameKind<Node extends CstNode>(node: CstNode, expected: Node): node is Node {
	return node.type === expected.type;
}

function copyToken(token: Token, { tokens }: Copying): Token {
	return tokens.get(token) ?? token;
}

function copyEntry(entry: Punctuated<CstNode>, copying: Copying): Punctuated<CstNode> {
	const node = copyNode(entry.node, copying);
	const separator = entry.separator && copyToken(entry.separator, copying);
	return node === entry.node && separator === entry.separator
		? entry
		: { ...entry, node, ...(separator ? { separator } : {}) };
}

function copyValue(value: CstValue, copying: Copying): CstValue {
	if (value === undefined) {
		return value;
	}

	if (Array.isArray(value)) {
		const next = value.map((item) => copyValue(item, copying));
		return next.some((item, at) => item !== value[at]) ? next : value;
	}

	if ("type" in value) {
		return copyNode(value, copying);
	}

	return "text" in value ? copyToken(value, copying) : copyEntry(value, copying);
}

function copyNode(node: CstNode, copying: Copying): CstNode {
	const source = copying.nodes.get(node) ?? node;
	const changed = slotsOf(source).flatMap((slot) => {
		const value = readSlot(source, slot);
		const next = copyValue(value, copying);
		return next === value ? [] : [[slot, next] as const];
	});
	const copy = changed.length === 0 ? source : { ...source, ...Object.fromEntries(changed) };
	copying.copies.set(node, copy).set(source, copy);
	return copy;
}
