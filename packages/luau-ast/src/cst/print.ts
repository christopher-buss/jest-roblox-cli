import assert from "node:assert/strict";

import type { SourceBytes } from "../spans/source-bytes.ts";
import type {
	CstBlock,
	CstInterpString,
	CstNode,
	CstRoot,
	CstValue,
	Token,
	TokenBounds,
	Trivia,
} from "./cst.ts";
import { isCstNode, isToken, tokenBounds, walkCst } from "./cst.ts";
import type { CstEdits, Removal, Replacement } from "./edit.ts";
import { INTERPOLATION_OPEN } from "./token/join.ts";
import { createPrintWriter, type PrintWriter } from "./token/print-writer.ts";
import type { TokenAttribution, TokenTrivia } from "./token/token.ts";
import { isNewlineWhitespace } from "./token/token.ts";

/**
 * A position in printed or original text: 1-based line, 0-based UTF-16
 * column.
 */
export interface CstPosition {
	/** The zero-based UTF-16 column within the line. */
	column: number;
	/** The one-based line number. */
	line: number;
}

/** One printed token traced back to where it came from. */
export interface CstSourcemapSegment {
	/** The token position in the printed output. */
	generated: CstPosition;
	/** Rule that constructed the token at this generated position. */
	generatedBy?: string;
	/** The token position in the original source. */
	original: CstPosition;
}

/** Printed source with the origins of its emitted tokens. */
export interface PrintedCst {
	/** The complete printed source. */
	code: string;
	/** Token origins in the order they were printed. */
	segments: Array<CstSourcemapSegment>;
}

/** Replacement and source-index settings for one print pass. */
export interface PrintOptions {
	/** Names the origin and the Rule of a token in place of its own. */
	attribution?: (token: Token) => TokenAttribution;
	/** Replacements to print in place of nodes. */
	edits?: CstEdits | undefined;
	/** The indexed source the tree was parsed from; needed for segments. */
	source?: SourceBytes;
	/** Tokens of the tree that print other trivia than their own. */
	trivia?: ReadonlyMap<Token, TokenTrivia> | undefined;
}

interface StatementPrint {
	preceded: boolean;
	started: boolean;
}

interface Printer extends PrintOptions {
	lastCode: string | undefined;
	segments: Array<CstSourcemapSegment>;
	statement: StatementPrint | undefined;
	writer: PrintWriter;
}

interface Replaced {
	replacement: Replacement;
	target: CstNode;
}

/**
 * Print a tree back to source: for each token in lexical order, its leading
 * trivia, its text, then its trailing trivia. A tree straight from the parser
 * prints byte-identical to its source. Before printing a node the printer
 * consults `edits` and prints the registered replacement in its place. Where
 * an edit would join two tokens or two statements, the printer adds a
 * separator: a space, or a `;` before a parenthesis.
 *
 * @param root - The tree to print.
 * @param edits - Replacements to print in place of nodes.
 * @returns The printed source.
 */
export function printCst(root: CstNode, edits?: CstEdits): string {
	return print(root, { edits }).code;
}

/**
 * {@link printCst} with one sourcemap segment per printed token, from the
 * token's original position with its byte column restated in UTF-16 units.
 *
 * @param root - The tree to print.
 * @param options - The indexed source, and the replacements.
 * @returns The printed source and its segments.
 */
export function printCstMapped(
	root: CstRoot,
	options: PrintOptions & {
		/** The indexed source the tree was parsed from. */
		source: SourceBytes;
	},
): PrintedCst {
	return print(root, options);
}

function print(root: CstNode, options: PrintOptions): PrintedCst {
	const printer = {
		...options,
		lastCode: undefined,
		segments: [],
		statement: undefined,
		writer: createPrintWriter(),
	} satisfies Printer;
	walk(printer, root);
	return { code: printer.writer.code(), segments: printer.segments };
}

function writeTrivia(printer: Printer, items: ReadonlyArray<Trivia>): void {
	for (const trivia of items) {
		// Stryker disable next-line ConditionalExpression: whitespace joins nothing, so the check only costs time
		if (trivia.kind === "whitespace") {
			printer.writer.space(trivia.text);
		} else {
			printer.writer.write(trivia.text);
		}
	}
}

function triviaOf({ edits, trivia }: Printer, token: Token): TokenTrivia {
	const printed = trivia?.get(token) ?? token;
	const slots = edits?.tokenSlotsFor(token);
	// Stryker disable next-line ConditionalExpression: the check only saves an object for each token
	return slots === undefined ? printed : { ...printed, ...slots };
}

function startCode(printer: Printer, text: string): string {
	const { statement } = printer;
	if (statement === undefined || statement.started) {
		return text;
	}

	const code = text.trimStart();
	if (code.length === 0) {
		return text;
	}

	const prefixLength = text.length - code.length;
	printer.writer.write(text.slice(0, prefixLength));
	if (statement.preceded && printer.lastCode !== ";" && code.startsWith("(")) {
		printer.writer.write(";");
	}

	statement.started = true;
	return code;
}

function addSegment(
	{ segments, source, writer }: Printer,
	{ caller, origin, text }: { caller: string | undefined; origin: Token["origin"]; text: string },
): void {
	if (source === undefined || origin === undefined || text.length === 0) {
		return;
	}

	writer.separate(text);
	const { beginColumn, beginLine } = origin;
	segments.push({
		generated: writer.position(),
		...(caller === undefined ? {} : { generatedBy: caller }),
		original: { column: source.toUtf16Column(beginLine, beginColumn) - 1, line: beginLine },
	});
}

function emitToken(printer: Printer, token: Token): void {
	const { leading, trailing } = triviaOf(printer, token);
	writeTrivia(printer, leading);
	const tokenText = printer.edits?.tokenSlotsFor(token)?.text ?? token.text;
	const text = startCode(printer, tokenText);
	// Stryker disable next-line ConditionalExpression: addSegment checks the source too, so the check only saves an object for each token
	if (printer.source !== undefined) {
		const { generatedBy, origin } = printer.attribution?.(token) ?? token;
		addSegment(printer, { caller: generatedBy, origin, text });
	}

	printer.writer.write(text);
	const lastCode = tokenText.at(-1);
	if (lastCode !== undefined) {
		printer.lastCode = lastCode;
	}

	writeTrivia(printer, trailing);
}

function printBlock(printer: Printer, block: CstBlock): void {
	const enclosing = printer.statement;
	const isPreceded = enclosing !== undefined && !enclosing.started && enclosing.preceded;
	let hasPrinted = false;
	for (const statement of block.body) {
		const current: StatementPrint = { preceded: isPreceded || hasPrinted, started: false };
		printer.statement = current;
		walk(printer, statement);
		hasPrinted ||= current.started;
	}

	if (enclosing !== undefined) {
		enclosing.started ||= hasPrinted;
	}

	printer.statement = enclosing;
}

function printInterpolation(printer: Printer, { parts }: CstInterpString): void {
	let isTouching: boolean | undefined;
	for (const part of parts) {
		const isOpened = isTouching === true && !isToken(part) && printer.lastCode === "{";
		printer.writer.follow(isOpened ? INTERPOLATION_OPEN : undefined);
		walk(printer, part);
		isTouching = isToken(part) && triviaOf(printer, part).trailing.length === 0;
	}
}

function walk(printer: Printer, value: CstValue): void {
	walkCst(value, {
		onNode: (target) => {
			const replacement = printer.edits?.replacementFor(target);
			if (replacement !== undefined) {
				printReplacement(printer, { replacement, target });
				return true;
			}

			if (target.type === "Block") {
				printBlock(printer, target);
				return true;
			}

			if (target.type === "InterpString") {
				printInterpolation(printer, target);
				return true;
			}

			return false;
		},
		onToken: (token) => {
			emitToken(printer, token);
		},
	});
}

function printRemoval(
	printer: Printer,
	{ first, last, removal }: TokenBounds & { removal: Removal },
): void {
	const leading = removal.preserveLeading ? triviaOf(printer, first).leading : [];
	const lineStart = leading.findLastIndex(isNewlineWhitespace) + 1;
	const indentation = leading.slice(lineStart);
	writeTrivia(printer, leading.slice(0, lineStart));

	const [firstTrailing] = triviaOf(printer, last).trailing;
	const isWholeLine =
		printer.writer.position().column === 0 &&
		indentation.every((trivia) => trivia.kind === "whitespace") &&
		(firstTrailing === undefined || isNewlineWhitespace(firstTrailing));
	if (isWholeLine) {
		return;
	}

	writeTrivia(printer, indentation);
	writeTrivia(printer, triviaOf(printer, last).trailing);
}

function printTextReplacement(
	printer: Printer,
	{
		first,
		last,
		replacement,
		target,
	}: Pick<Replaced, "target"> &
		TokenBounds & { replacement: Exclude<Replacement, CstNode | Removal> },
): void {
	if (replacement.preserveLeading !== false) {
		writeTrivia(printer, triviaOf(printer, first).leading);
	}

	const startedText = startCode(printer, replacement.text);
	const code = startedText.trimStart();
	printer.writer.write(startedText.slice(0, startedText.length - code.length));
	const caller = printer.edits?.callerFor(target);
	addSegment(printer, { caller, origin: first.origin, text: code });
	printer.writer.write(code);
	const lastCode = code.trimEnd().at(-1);
	if (lastCode !== undefined) {
		printer.lastCode = lastCode;
	}

	if (replacement.preserveTrailing !== false) {
		writeTrivia(printer, triviaOf(printer, last).trailing);
	}
}

function printReplacement(printer: Printer, { replacement, target }: Replaced): void {
	if (isCstNode(replacement) && printer.edits?.hasOwnTrivia(target) === true) {
		walk(printer, replacement);
		return;
	}

	const bounds = tokenBounds(target);
	assert(bounds !== undefined, "a replaced node has no tokens");
	const { first, last } = bounds;
	if ("remove" in replacement) {
		printRemoval(printer, { ...bounds, removal: replacement });
		return;
	}

	if (isCstNode(replacement)) {
		writeTrivia(printer, triviaOf(printer, first).leading);
		walk(printer, replacement);
		writeTrivia(printer, triviaOf(printer, last).trailing);
		return;
	}

	printTextReplacement(printer, { first, last, replacement, target });
}
