import {
	decodeLuauString,
	indexSourceBytes,
	loadLuauParser,
	printCst,
	visitBlock,
} from "@isentinel/luau-ast";
import type { AstStatBlock } from "@isentinel/luau-ast";
import { forEachCstNode, forEachToken } from "@isentinel/luau-ast/cst";
import type { CstRoot } from "@isentinel/luau-ast/cst";

import * as fc from "fast-check";
import { describe, it } from "vitest";

import { parseCst } from "#test/helpers/integration/parse-cst";

const SEED = 750;

const lineEnd = fc.constantFrom("\n", "\r\n", "\r", "\r\r\n", "\n\r", "\r\r");
const words = fc
	.array(
		fc.constantFrom("a", "é", "\u2028", " ", "=", "[", "]", "--", '"', "`", "{", "@native"),
		{
			maxLength: 4,
		},
	)
	.map((parts) => parts.join(""));
const lines = fc.array(fc.oneof(words, lineEnd), { maxLength: 4 }).map((parts) => parts.join(""));
const longBracket = fc
	.tuple(fc.constantFrom("", "=", "=="), lines)
	.map(([level, body]) => `[${level}[${body}]${level}]`);
const lineComment = fc
	.tuple(fc.constantFrom("--", "--!", "-- "), words, lineEnd)
	.map((parts) => parts.join(""));
const comment = fc.oneof(
	{ arbitrary: lineComment, weight: 3 },
	{ arbitrary: longBracket.map((text) => `--${text}`), weight: 1 },
);
const space = fc.oneof(fc.constantFrom(" ", "\t", "\v", "\f"), lineEnd);
const gap = fc.array(fc.oneof(comment, space), { maxLength: 4 }).map((parts) => parts.join(""));

const escape = fc.oneof(
	fc.constantFrom(
		"a",
		"é",
		"--",
		"\\\\",
		"\\n",
		"\\xEF\\xBB\\xBF",
		"\\\u2028",
		"\\\n",
		"\\\r\n",
		"\\\r",
	),
	fc.array(space).map((parts) => `\\z${parts.join("")}`),
);
const quoted = fc.array(escape, { maxLength: 4 }).map((parts) => `"${parts.join("")}"`);
const literal = fc.oneof(quoted, longBracket);

const statement = fc.oneof(
	literal.map((text) => ["local", "a", "=", text]),
	literal.map((text) => ["local", "a", "=", "`x\\\r{", text, "}\\\r\ny`"]),
	literal.map((text) => ["type", "T", "=", "{", "[", text, "]", ":", "number", "}"]),
	fc.constantFrom(
		["@native", "local", "function", "f", "(", ")", "end"],
		["@[", "native", ",", "deprecated", "]", "function", "f", "(", "a", ":", "T", ")", "end"],
	),
);
const source = fc
	.array(statement, { maxLength: 3, minLength: 1 })
	.chain((statements) => {
		return fc.tuple(
			gap,
			...statements.flat().map((token) => gap.map((trivia) => `${token} ${trivia}`)),
		);
	})
	.map((parts) => parts.join(""));

function commentTexts(root: CstRoot): Array<string> {
	const texts: Array<string> = [];
	forEachToken(root, ({ leading, trailing }) => {
		for (const { kind, text } of [...leading, ...trailing]) {
			texts.push(...(kind === "whitespace" ? [] : [text.replace(/\r$/, "")]));
		}
	});
	return texts;
}

function literalValues(root: CstRoot): Array<string> {
	const values: Array<string> = [];
	forEachCstNode(root, (node) => {
		values.push(...(node.type === "String" ? [decodeLuauString(node.token.text)] : []));
	});
	return values;
}

function parserValues(root: AstStatBlock): Array<string> {
	const values: Array<string> = [];
	visitBlock(root, {
		visitExprConstantString: ({ value }) => {
			values.push(value);
			return false;
		},
	});
	return values;
}

describe("line ends", () => {
	it("should read comments and strings as the Luau parser does", async ({ expect }) => {
		expect.hasAssertions();

		const isEqual = fc.property(source, (text) => {
			const parsed = loadLuauParser().parse(text);
			fc.pre(parsed.ok);
			const root = parseCst(text);
			const bytes = indexSourceBytes(text);

			expect(printCst(root)).toBe(text);
			expect(commentTexts(root)).toStrictEqual(
				parsed.comments.map(({ location }) => bytes.sliceSpan(location)),
			);
			expect(literalValues(root)).toStrictEqual(parserValues(parsed.root));
		});

		await expect(fc.assert(isEqual, { numRuns: 1000, seed: SEED })).resolves.toBeUndefined();
	});

	it.for(["\n", "\r\n", "\r", "\r\r\n", "\n\r"])(
		"should find a token that the parser does not record after a comment and %j",
		(end, { expect }) => {
			expect.assertions(2);

			const text = `-- a${end}@native local function f() end`;
			const root = parseCst(text);

			expect(printCst(root)).toBe(text);
			expect(commentTexts(root)).toStrictEqual(["-- a"]);
		},
	);
});
