import type { LuauSpan } from "../ast-types.ts";
import type { Trivia } from "./token/token.ts";

/**
 * The mark of a value that code may write. A finished node or token does not
 * have it, so the compiler refuses one where a writable value is wanted.
 * @template Finished - The finished type of the marked value.
 */
export interface BuiltBrand<Finished> {
	/** Present in the type only; no value holds it. */
	readonly builtFrom: Finished;
}

/**
 * A subtree that code builds and that no finished tree holds yet: each slot is
 * writable, and each child is built also. A Trivia list can be the list of a
 * finished token, so a change to it assigns a new list.
 * @template Finished - The finished type of the subtree.
 */
export type Built<Finished> = Finished extends Leaf
	? Finished
	: Finished extends ReadonlyArray<Trivia>
		? Finished
		: Finished extends ReadonlyArray<infer Element>
			? Array<Built<Element>>
			: {
					-readonly [
						Slot in keyof (BuiltBrand<Finished> & Finished)
					]: Slot extends keyof Finished ? Built<Finished[Slot]> : Finished;
				};

/**
 * One finished node, token, list or list entry with writable slots. Its
 * children stay finished.
 * @template Finished - The finished type of the value.
 */
export type Writable<Finished> = BuiltBrand<Finished> & {
	-readonly [Slot in keyof Finished]: Finished[Slot];
};

/**
 * A built node after a graft: each grafted slot holds a finished child, and
 * each other slot stays as it was.
 * @template Node - The type of the node before the graft.
 * @template Children - The finished children by slot.
 */
export type Grafted<Node, Children> = {
	[Slot in keyof Node]: Slot extends keyof Children ? Children[Slot] : Node[Slot];
};

/**
 * A copy of a tree and of the values that hold its nodes.
 * @template Finished - The finished type of the tree.
 * @template Linked - The type of the values.
 */
export interface LinkedCopy<Finished, Linked> {
	/** The values, which hold nodes of the copy. */
	linked: Linked;
	/** The copy of the tree. */
	tree: Built<Finished>;
}

/** A slot value that is not a node, a token or a list. */
type Leaf = boolean | LuauSpan | number | string | undefined;

/**
 * The writable type of one finished node, token or list, for a write in
 * place. A baseline counts the calls, and it only falls: register an edit
 * with the ledger, or build the subtree as {@link Built}.
 *
 * @template Finished - The finished type of the value.
 * @param value - The finished node, token, list or list entry to write.
 * @returns The same value with writable slots; its children stay finished.
 */
export function writable<Finished extends object>(value: Finished): Writable<Finished> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the one counted way to the writable type of a finished value
	return value as Writable<Finished>;
}

/**
 * Put finished children into slots of a built node. A child stays finished:
 * write the node through the returned value, whose type gives no write access
 * to a grafted child. A parent that holds the node keeps its built type, and
 * the compiler does not find a write to the child through that parent: finish
 * each write of the parent before the graft.
 *
 * @template Finished - The finished type of the built node.
 * @template Slots - The slots that take a child.
 * @template Node - The type of the built node before the graft.
 * @param node - The built node.
 * @param children - The finished value for each slot.
 * @returns The same node.
 */
export function graft<Finished, Slots extends keyof Finished, Node extends BuiltBrand<Finished>>(
	node: BuiltBrand<Finished> & Node,
	children: Pick<Finished, Slots>,
): Grafted<Node, Pick<Finished, Slots>> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a grafted slot holds a finished child, which the built type refuses
	return Object.assign(node, children) as Grafted<Node, Pick<Finished, Slots>>;
}

export function ownTree<Finished>(tree: Finished): Built<Finished> {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the caller made the tree and no other code holds it
	return tree as Built<Finished>;
}

/**
 * Copy a finished tree, so that code may write the copy. The Trivia lists of
 * the copy are its own.
 *
 * @template Finished - The finished type of the tree.
 * @param tree - The tree, subtree or token to copy.
 * @returns The copy, which no finished tree holds.
 */
export function cloneTree<Finished extends object>(tree: Finished): Built<Finished> {
	return ownTree(structuredClone(tree));
}

/**
 * {@link cloneTree} together with values that hold nodes of the tree, so that
 * each of them holds the same node of the copy.
 *
 * @template Finished - The finished type of the tree.
 * @template Linked - The type of the values.
 * @param tree - The tree to copy.
 * @param linked - The values that hold nodes of the tree.
 * @returns The copy, and the values with its nodes.
 */
export function cloneLinkedTree<Finished extends object, Linked>(
	tree: Finished,
	linked: Linked,
): LinkedCopy<Finished, Linked> {
	const copy = structuredClone({ linked, tree });
	return { linked: copy.linked, tree: ownTree(copy.tree) };
}
