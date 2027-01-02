import type { LuauSpan } from "../ast-types.ts";
import type { CstNode, Token, TokenSlots } from "./cst.ts";
import { forEachCstNode, isCstNode, tokenBounds, walkCst } from "./cst.ts";
import { writable } from "./write.ts";

/**
 * Text printed in a node's place. The node's outer trivia stays on both
 * sides unless a switch says otherwise.
 */
export interface TextReplacement {
	/** Whether to retain the trivia before the replaced node. */
	preserveLeading?: boolean;
	/** Whether to retain the trivia after the replaced node. */
	preserveTrailing?: boolean;
	/** The literal source printed in the target node's place. */
	text: string;
}

/**
 * Nothing prints in the node's place. When the node held a whole line, its
 * indentation and newline go with it so no blank line is left; the comments
 * above it stay unless `preserveLeading` is off. A node sharing its line
 * keeps the whitespace on both sides.
 */
export interface Removal {
	/** Whether to retain the trivia before the replaced node. */
	preserveLeading: boolean;
	/** The discriminator selecting omission of the target node. */
	remove: true;
}

/**
 * What prints in a node's place: a subtree, text, or nothing. A subtree
 * keeps the node's outer trivia on both sides, and its origin-less tokens
 * take the origin of the node's first token so the sourcemap traces them
 * there.
 */
export type Replacement = CstNode | Removal | TextReplacement;

/** A target node and the caller registering its replacement. */
export interface ReplaceOptions {
	/** Named in the error when a second caller replaces the same node. */
	caller: string;
	/** The subtree, text, or removal to print in the target's place. */
	replacement: Replacement;
	/** The node whose printed output is replaced. */
	target: CstNode;
	/**
	 * Whose outer trivia prints around a subtree: that of the target, which is
	 * the default, or the subtree's own. A subtree with its own trivia takes
	 * no origin and no caller from the target, and it can have no token: then
	 * nothing prints.
	 */
	trivia?: "own" | "target" | undefined;
}

/** A token and the slots to print in place of its own. */
export interface TokenEditOptions {
	/** Named in the error when a second edit replaces the same text. */
	caller: string;
	/** The text and the trivia that change. */
	slots: TokenSlots;
	/** The token to change; its origin stays. */
	target: Token;
}

/**
 * A node that prints inside its own replacement.
 * @template Node - The type of the node.
 */
export interface WrapOptions<Node extends CstNode = CstNode> {
	/**
	 * Builds the replacement. `inner` stands for the target and prints as the
	 * target does now, with the edit that the target has. Use it exactly one
	 * time, and do not use the target.
	 */
	around: (inner: Node) => CstNode;
	/** Named in the error when a second caller replaces the same node. */
	caller: string;
	/** The node to wrap. */
	target: Node;
}

/** The statement to remove and the trivia retention policy. */
export interface RemoveOptions {
	/** The rule name used to identify conflicting registrations. */
	caller: string;
	/** Whether the comments above the node survive. */
	preserveLeading: boolean;
	/** A statement, or a list item that goes with its separator. */
	statement: CstNode;
}

/** A binding identity paired with its new spelling. */
export interface RenameOptions {
	/** The new identifier. */
	name: string;
	/** The serializer's binding number. */
	binding: number;
}

/**
 * The replacements the printer consults before printing a node or a token.
 * Two callers that replace the same node, or the same token's text, are a
 * conflict, reported by both names.
 */
export interface CstEdits {
	/** Caller that registered a node's replacement. */
	callerFor: (node: CstNode) => string | undefined;
	/** Whether the node's replacement prints its own outer trivia. */
	hasOwnTrivia: (node: CstNode) => boolean;
	/** Print nothing in the statement's place; see {@link Removal}. */
	remove: (options: RemoveOptions) => void;
	/**
	 * Register a replacement, rejecting a second registration for the target.
	 */
	replace: (options: ReplaceOptions) => void;
	/** Read the replacement registered for a node, if any. */
	replacementFor: (node: CstNode) => Replacement | undefined;
	/**
	 * Change the text or the trivia of a token. A second text is rejected; a
	 * second trivia takes the place of the first. The token itself keeps its
	 * slots: read the changed ones with `tokenSlotsFor`, which throws when a
	 * changed slot was also written in the token.
	 */
	replaceToken: (options: TokenEditOptions) => void;
	/** Read the slots registered for a token, if any. */
	tokenSlotsFor: (token: Token) => TokenSlots | undefined;
	/**
	 * Print a node inside a replacement, which has its own outer trivia. The
	 * target can have an edit, which moves to the inner node.
	 */
	wrap: <Node extends CstNode>(options: WrapOptions<Node>) => void;
}

interface Registered {
	caller: string;
	hasOwnTrivia: boolean;
	replacement: Replacement;
}

interface TokenEdit {
	original: Required<TokenSlots>;
	slots: TokenSlots;
	textCaller: string | undefined;
}

type Ledger = Map<CstNode, Registered>;

interface AnchorOptions {
	origin: LuauSpan;
	replacements: Ledger;
	subtree: CstNode;
}

/**
 * An empty ledger of replacements.
 *
 * @returns The ledger.
 */
export function createCstEdits(): CstEdits {
	const replacements: Ledger = new Map();

	function replace(options: ReplaceOptions): void {
		register(replacements, options);
	}

	return {
		callerFor: (node) => replacements.get(node)?.caller,
		hasOwnTrivia: (node) => replacements.get(node)?.hasOwnTrivia === true,
		remove: ({ caller, preserveLeading, statement }) => {
			replace({ caller, replacement: { preserveLeading, remove: true }, target: statement });
		},
		replace,
		replacementFor: (node) => replacements.get(node)?.replacement,
		...createTokenEdits(),
		wrap: ({ around, caller, target }) => {
			const inner = { ...target };
			const existing = replacements.get(target);
			if (existing !== undefined) {
				replacements.delete(target);
				replacements.set(inner, existing);
			}

			replace({ caller, replacement: around(inner), target, trivia: "own" });
		},
	};
}

/**
 * {@link renameBinding} for many bindings in one walk.
 *
 * @param root - The tree, or the subtree, to rename within.
 * @param names - The new name of each binding to rename.
 */
export function renameBindings(root: CstNode, names: ReadonlyMap<number, string>): void {
	forEachCstNode(root, (node) => {
		if (node.type === "LocalDecl" || node.type === "LocalRef") {
			writable(node.name).text = names.get(node.binding) ?? node.name.text;
		}
	});
}

/**
 * Rename a binding: every declaration and reference sharing the binding gets
 * the new name. Identity, not text, selects the tokens, so a shadowing local
 * of the same name is untouched.
 *
 * @param root - The tree, or the subtree, to rename within.
 * @param options - The binding and its new name.
 */
export function renameBinding(root: CstNode, { name, binding }: RenameOptions): void {
	renameBindings(root, new Map([[binding, name]]));
}

function markGenerated(subtree: CstNode, caller: string): void {
	walkCst(subtree, {
		onToken: (token) => {
			if (token.origin === undefined) {
				writable(token).generatedBy ??= caller;
			}
		},
	});
}

function anchor({ origin, replacements, subtree }: AnchorOptions): void {
	walkCst(subtree, {
		onNode: (node) => {
			const inner = replacements.get(node)?.replacement;
			if (isCstNode(inner)) {
				anchor({ origin, replacements, subtree: inner });
			}
		},
		onToken: (token) => {
			writable(token).origin ??= origin;
		},
	});
}

function register(
	replacements: Ledger,
	{ caller, replacement, target, trivia }: ReplaceOptions,
): void {
	const existing = replacements.get(target);
	if (existing !== undefined) {
		const { beginColumn, beginLine } = target.location;
		throw new Error(
			`${caller} cannot replace the ${target.type} at ${String(beginLine)}:${String(beginColumn)}: ${existing.caller} already replaced it`,
		);
	}

	const hasOwnTrivia = trivia === "own";
	if (!hasOwnTrivia && isCstNode(replacement)) {
		markGenerated(replacement, caller);
		const origin = tokenBounds(target)?.first.origin;
		if (origin !== undefined) {
			anchor({ origin, replacements, subtree: replacement });
		}
	}

	replacements.set(target, { caller, hasOwnTrivia, replacement });
}

function assertUnwritten(token: Token, { original, slots }: TokenEdit): void {
	for (const slot of ["leading", "text", "trailing"] as const) {
		if (slots[slot] !== undefined && token[slot] !== original[slot]) {
			throw new Error(
				`the ${slot} of token "${original.text}" was written in place after an edit replaced it`,
			);
		}
	}
}

function createTokenEdits(): Pick<CstEdits, "replaceToken" | "tokenSlotsFor"> {
	const edited = new Map<Token, TokenEdit>();
	function editOf(token: Token): TokenEdit | undefined {
		const edit = edited.get(token);
		if (edit !== undefined) {
			assertUnwritten(token, edit);
		}

		return edit;
	}

	return {
		replaceToken: ({ caller, slots, target }) => {
			const earlier = editOf(target);
			const textCaller = earlier?.textCaller;
			if (textCaller !== undefined && slots.text !== undefined) {
				throw new Error(
					`${caller} cannot replace the text of token "${target.text}": ${textCaller} already replaced it`,
				);
			}

			const { leading, text, trailing } = target;
			edited.set(target, {
				original: { leading, text, trailing },
				slots: { ...earlier?.slots, ...slots },
				textCaller: slots.text === undefined ? textCaller : caller,
			});
		},
		tokenSlotsFor: (token) => editOf(token)?.slots,
	};
}
