import type { LuauSpan } from "../../ast-types.ts";
import type { Built } from "../write.ts";
import { ownTree } from "../write.ts";

/** Whitespace or a comment between source tokens. */
export interface Trivia {
	/** Whether the trivia is whitespace, a line comment, or a block comment. */
	readonly kind: "blockComment" | "comment" | "whitespace";
	/**
	 * Source spelling of this trivia segment. A line comment that a carriage
	 * return ends keeps that carriage return.
	 */
	readonly text: string;
}

/** A source token: its text, where it came from, and the trivia around it. */
export interface Token {
	/**
	 * Rule that constructed this token, retained across the checkpoint parse.
	 */
	readonly generatedBy?: string;
	/** Trivia between the previous token's trailing trivia and this token. */
	readonly leading: ReadonlyArray<Trivia>;
	/**
	 * Where the token sat: 1-based, exclusive end, UTF-8 byte columns. Absent
	 * on a token that came from node construction rather than the source.
	 */
	readonly origin?: LuauSpan;
	/** The printer emits whatever is here. */
	readonly text: string;
	/** Trivia after the token up to and including the first newline. */
	readonly trailing: ReadonlyArray<Trivia>;
}

/** The text and the trivia of a token that an edit changes. */
export type TokenSlots = Partial<Pick<Token, "leading" | "text" | "trailing">>;

/** The trivia printed around a token in place of its own. */
export type TokenTrivia = Pick<Token, "leading" | "trailing">;

/** What the segment of a printed token says about it. */
export interface TokenAttribution {
	/** The Rule that made the token. */
	readonly generatedBy?: string | undefined;
	/** The place of the token in the source. */
	readonly origin?: LuauSpan | undefined;
}

export function createToken(text: string, origin: LuauSpan): Built<Token> {
	return ownTree<Token>({ leading: [], origin, text, trailing: [] });
}

/**
 * Whether a value in the tree is a token rather than a node, a list, or a
 * punctuated entry.
 *
 * @param value - Any value reached by walking the tree.
 * @returns Whether it is a token.
 */
export function isToken(value: unknown): value is Token {
	return (
		typeof value === "object" &&
		value !== null &&
		"text" in value &&
		typeof value.text === "string" &&
		"leading" in value &&
		Array.isArray(value.leading) &&
		"trailing" in value &&
		Array.isArray(value.trailing)
	);
}

export function isNewlineWhitespace(trivia: Trivia): boolean {
	return trivia.kind === "whitespace" && trivia.text.includes("\n");
}

export function findEdge<Value>(
	values: ReadonlyArray<Value>,
	{ edgeOf, isLast }: { edgeOf: (value: Value) => Token | undefined; isLast: boolean },
): Token | undefined {
	const ordered = isLast ? values.toReversed() : values;
	for (const value of ordered) {
		const token = edgeOf(value);
		if (token !== undefined) {
			return token;
		}
	}

	return undefined;
}
