import assert from "node:assert/strict";

import type {
	CstAttribute,
	CstAttributeList,
	CstFunctionTypeArgument,
	CstGenerics,
	CstGenericType,
	CstGenericTypePack,
	CstType,
	CstTypePack,
	CstTypeTableItem,
} from "./nodes/cst-types.ts";
import type {
	CstElseIfExpr,
	CstExpr,
	CstFunctionBody,
	CstLocalDeclaration,
	CstTableItem,
	CstTypeArguments,
} from "./nodes/expression-types.ts";
import { CST_SLOTS, punctuatedSlots } from "./nodes/slots.ts";
import type {
	CstBlock,
	CstElseIf,
	CstExternTypeMethod,
	CstRoot,
	CstStat,
} from "./nodes/statement-types.ts";
import type {
	BuiltValue,
	CstValue,
	CstWalker,
	OwnWalker,
	TokenBounds,
} from "./nodes/walk-types.ts";
import type { Token } from "./token/token.ts";
import { findEdge } from "./token/token.ts";
import type { Built } from "./write.ts";
import { ownTree } from "./write.ts";

export type * from "./nodes/cst-types.ts";
export type * from "./nodes/expression-types.ts";
export type * from "./nodes/statement-types.ts";
export type { BuiltValue, CstValue, CstWalker, TokenBounds } from "./nodes/walk-types.ts";
export { wouldJoin } from "./token/join.ts";
export type { Token, TokenAttribution, TokenSlots, TokenTrivia, Trivia } from "./token/token.ts";
export { isToken } from "./token/token.ts";
export type { Built, BuiltBrand, Grafted, LinkedCopy, Writable } from "./write.ts";
export { cloneLinkedTree, cloneTree, graft, writable } from "./write.ts";

/**
 * Every node kind the serializer emits.
 */
export const CST_NODE_KINDS = [
	"Assign",
	"Attribute",
	"AttributeList",
	"Binary",
	"Block",
	"Bool",
	"Break",
	"Call",
	"CompoundAssign",
	"Continue",
	"DeclareExternType",
	"DeclareFunction",
	"DeclareGlobal",
	"Do",
	"ElseIf",
	"ElseIfExpr",
	"ExprStat",
	"ExternTypeMethod",
	"For",
	"ForIn",
	"FunctionBody",
	"FunctionExpr",
	"FunctionStat",
	"FunctionTypeArgument",
	"Generics",
	"GenericType",
	"GenericTypePack",
	"Global",
	"Group",
	"If",
	"IfElse",
	"IndexExpr",
	"IndexName",
	"Instantiate",
	"InterpString",
	"Local",
	"LocalDecl",
	"LocalFunction",
	"LocalRef",
	"Nil",
	"Number",
	"Repeat",
	"Return",
	"Root",
	"String",
	"Table",
	"TableItem",
	"TypeAlias",
	"TypeArguments",
	"TypeAssertion",
	"TypeFunction",
	"TypeFunctionStat",
	"TypeGroup",
	"TypeIntersection",
	"TypeOptional",
	"TypePackExplicit",
	"TypePackGeneric",
	"TypePackVariadic",
	"TypeReference",
	"TypeSingletonBool",
	"TypeSingletonString",
	"TypeTable",
	"TypeTableItem",
	"TypeTypeof",
	"TypeUnion",
	"Unary",
	"Varargs",
	"While",
] as const;

/** A discriminator emitted by the pinned CST serializer. */
export type CstNodeKind = (typeof CST_NODE_KINDS)[number];

/** Any node emitted by the pinned CST serializer. */
export type CstNode =
	| CstAttribute
	| CstAttributeList
	| CstBlock
	| CstElseIf
	| CstElseIfExpr
	| CstExpr
	| CstExternTypeMethod
	| CstFunctionBody
	| CstFunctionTypeArgument
	| CstGenerics
	| CstGenericType
	| CstGenericTypePack
	| CstLocalDeclaration
	| CstRoot
	| CstStat
	| CstTableItem
	| CstType
	| CstTypeArguments
	| CstTypePack
	| CstTypeTableItem;

const kindSet: ReadonlySet<string> = new Set(CST_NODE_KINDS);

const slotsByKind: ReadonlyMap<string, ReadonlyArray<string>> = new Map(
	CST_NODE_KINDS.map((kind): [string, ReadonlyArray<string>] => [kind, CST_SLOTS[kind]]),
);

/**
 * Whether a value is a plain object whose slots can be walked: a node, a
 * punctuated entry, or a span.
 *
 * @param value - Any value reached by walking the tree.
 * @returns Whether it is a plain object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Whether a value in the tree is a node rather than a token, a list, or a
 * punctuated entry.
 *
 * @param value - Any value reached by walking the tree.
 * @returns Whether it is a node.
 */
export function isCstNode(value: unknown): value is CstNode {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		typeof value.type === "string" &&
		kindSet.has(value.type)
	);
}

/**
 * The value of one slot of a node.
 *
 * @param node - The node that holds the slot.
 * @param slot - A name that {@link slotsOf} gives.
 * @returns The node, token or list, or `undefined` for an absent slot.
 */
export function readSlot(node: CstNode, slot: string): CstValue {
	// eslint-disable-next-line flawless/no-reflect-get -- slot names come from the parsed Lute JSON, not from the node types
	const value = Reflect.get(node, slot);
	if (!isSlotValue(value)) {
		assert.fail(`${node.type}.${slot} holds no node, token, or list`);
	}

	return value;
}

/**
 * The names of the slots of a node, in lexical order.
 *
 * @param node - Decides which slots there are.
 * @returns Each slot of its kind, also an absent one.
 */
export function slotsOf(node: CstNode): ReadonlyArray<string> {
	const slots = slotsByKind.get(node.type);
	if (slots === undefined) {
		assert.fail(`${node.type} is not a node kind`);
	}

	return slots;
}

/**
 * Pre-order walk over every value under a tree in lexical order, visiting
 * each node's slots in `CST_SLOTS` order whatever order its keys are in.
 *
 * @param value - The tree, subtree, or slot to walk.
 * @param walker - The hooks to call.
 */
export function walkCst(value: BuiltValue, walker: OwnWalker): void;
/** The walk of a finished tree, which gives its hooks no write access. */
export function walkCst(value: CstValue, walker: CstWalker): void;
export function walkCst(value: CstValue, walker: OwnWalker): void {
	walkTree(value, walker);
}

/**
 * Whether any node under a tree satisfies a predicate. The walk stops at the
 * first match.
 *
 * @param value - The tree, subtree, or slot to walk.
 * @param predicate - Tested against every node, the root included.
 * @returns Whether any node matched.
 */
export function someCstNode(value: CstValue, predicate: (node: CstNode) => boolean): boolean {
	function some(child: CstValue): boolean {
		if (child === undefined) {
			return false;
		}

		if (Array.isArray(child)) {
			for (const element of child) {
				if (some(element)) {
					return true;
				}
			}

			return false;
		}

		if (!("type" in child)) {
			return !("text" in child) && some(child.node);
		}

		if (predicate(child)) {
			return true;
		}

		for (const slot of slotsOf(child)) {
			if (some(readSlot(child, slot))) {
				return true;
			}
		}

		return false;
	}

	return some(value);
}

/**
 * Visit every token under a tree, in source order.
 *
 * @param value - The tree, subtree, or slot to walk.
 * @param visit - Called on each token.
 */
export function forEachToken(value: BuiltValue, visit: (token: Built<Token>) => void): void;
/** The walk of a finished tree, which gives `visit` no write access. */
export function forEachToken(value: CstValue, visit: (token: Token) => void): void;
export function forEachToken(value: CstValue, visit: (token: Built<Token>) => void): void {
	walkTree(value, { onToken: visit });
}

/**
 * The first and last token under a node, or `undefined` for a node with no
 * tokens, such as an empty block.
 *
 * @param node - The subtree whose outermost tokens are read.
 * @returns Its outermost tokens.
 */
export function tokenBounds(node: Built<CstNode>): TokenBounds<Built<Token>> | undefined;
/** The outermost tokens of a finished node, which the caller may not write. */
export function tokenBounds(node: CstNode): TokenBounds | undefined;
export function tokenBounds(node: CstNode): TokenBounds | undefined {
	const first = edgeToken(node, { isLast: false });
	if (first === undefined) {
		return undefined;
	}

	const last = edgeToken(node, { isLast: true });
	// Stryker disable next-line ConditionalExpression: a node with a first token has a last one
	assert(last !== undefined, "a node with a first token has a last one");
	return { first, last };
}

/**
 * Visit every node under a tree, each before its children.
 *
 * @param value - The tree, subtree, or slot to walk.
 * @param visit - Called on each node.
 */
export function forEachCstNode(value: BuiltValue, visit: (node: Built<CstNode>) => void): void;
/** The walk of a finished tree, which gives `visit` no write access. */
export function forEachCstNode(value: CstValue, visit: (node: CstNode) => void): void;
export function forEachCstNode(value: CstValue, visit: (node: Built<CstNode>) => void): void {
	walkTree(value, {
		onNode: (node) => {
			visit(node);
		},
	});
}

function isSlotRecord(
	value: unknown,
): value is Partial<Record<"leading" | "text" | "trailing" | "type", unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSlotValue(value: unknown): value is CstValue {
	if (!isSlotRecord(value)) {
		return value === undefined || Array.isArray(value);
	}

	return typeof value.type === "string"
		? kindSet.has(value.type)
		: typeof value.text === "string" &&
				Array.isArray(value.leading) &&
				Array.isArray(value.trailing);
}

function walkTree(value: CstValue, { onExit, onNode, onToken, skipSlot }: OwnWalker): void {
	function walk(child: CstValue, parent: CstNodeKind | undefined): void {
		if (child === undefined) {
			return;
		}

		if (Array.isArray(child)) {
			for (const element of child) {
				walk(element, parent);
			}
		} else if (!("type" in child)) {
			if ("text" in child) {
				onToken?.(ownTree(child));
				return;
			}

			for (const slot of punctuatedSlots(parent)) {
				walk(child[slot], parent);
			}
		} else if (onNode?.(ownTree(child)) !== true) {
			for (const slot of slotsOf(child)) {
				if (skipSlot?.(ownTree(child), slot) !== true) {
					walk(readSlot(child, slot), child.type);
				}
			}

			onExit?.(ownTree(child));
		}
	}

	walk(value, undefined);
}

function edgeToken(node: CstNode, { isLast }: { isLast: boolean }): Token | undefined {
	function edge(child: CstValue, parent: CstNodeKind | undefined): Token | undefined {
		if (child === undefined) {
			return undefined;
		}

		if (Array.isArray(child)) {
			return findEdge(child, { edgeOf: (element) => edge(element, parent), isLast });
		}

		if ("type" in child) {
			return findEdge(slotsOf(child), {
				edgeOf: (slot) => edge(readSlot(child, slot), child.type),
				isLast,
			});
		}

		return "text" in child
			? child
			: findEdge(punctuatedSlots(parent), {
					edgeOf: (slot) => edge(child[slot], parent),
					isLast,
				});
	}

	return edge(node, undefined);
}
