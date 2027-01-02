import { fromPartial } from "@total-typescript/shoehorn";

import { assert, describe, it } from "vitest";

import cst from "#test/fixtures/trees/cst.json" with { type: "json" };
import { numberNode, owned } from "#test/helpers/unit/cst";
import { cstTree } from "#test/helpers/unit/trees";
import type { SourceBytes } from "../spans/source-bytes.ts";
import type {
	CstBlock,
	CstIndexName,
	CstInterpString,
	CstNode,
	CstRoot,
	CstStat,
	Token,
	TokenSlots,
	TokenTrivia,
	Trivia,
} from "./cst.ts";
import type { CstEdits, Replacement } from "./edit.ts";
import { printCst, printCstMapped } from "./print.ts";

function editFor(target: CstNode, replacement: Replacement): CstEdits {
	return fromPartial<CstEdits>({
		callerFor: () => {},
		hasOwnTrivia: () => false,
		replacementFor: (node: CstNode) => (node === target ? replacement : undefined),
		tokenSlotsFor: () => {},
	});
}

function ownEditFor(target: CstNode, replacement: CstNode): CstEdits {
	return { ...editFor(target, replacement), hasOwnTrivia: (node) => node === target };
}

function slotsFor(target: Token, slots: TokenSlots): CstEdits {
	return fromPartial<CstEdits>({
		replacementFor: () => {},
		tokenSlotsFor: (token: Token) => (token === target ? slots : undefined),
	});
}

function sourceIndex() {
	const columns: Array<[number, number]> = [];
	const source = fromPartial<SourceBytes>({
		toUtf16Column: (line: number, column: number) => {
			columns.push([line, column]);
			return column + 10;
		},
	});
	return { columns, source };
}

function renamedIndex(field: CstIndexName, replacement?: Replacement): CstEdits {
	return fromPartial<CstEdits>({
		callerFor: () => {},
		hasOwnTrivia: () => false,
		replacementFor: (node: CstNode) => (node === field ? replacement : undefined),
		tokenSlotsFor: (token: Token) => (token === field.index ? { text: "count" } : undefined),
	});
}

function assignedField(root: CstRoot): CstIndexName {
	const statement = root.body.body[0]!;
	assert(statement.type === "Assign");
	const field = statement.variables[0]!.node;
	assert(field.type === "IndexName");
	return field;
}

function terminatedCall() {
	const root = cstTree("f()\nlocal y = 1\n_G.cfg.x = 1\n");
	const first = root.body.body[0]!;
	assert(first.type === "ExprStat" && first.expr.type === "Call");
	const close = first.expr.close!;
	first.semicolon = owned<Token>({ leading: [], text: ";", trailing: close.trailing });
	owned(close).trailing = [];
	return root;
}

function editsFor(replacements: ReadonlyMap<CstNode, Replacement>): CstEdits {
	return fromPartial<CstEdits>({
		callerFor: () => {},
		hasOwnTrivia: () => false,
		replacementFor: (node: CstNode) => replacements.get(node),
		tokenSlotsFor: () => {},
	});
}

function blockOf(...body: Array<CstStat>): CstBlock {
	return { body, location: numberNode().location, type: "Block" };
}

function numberToken(text: string): Token {
	return { ...numberNode().token, text };
}

function blockComment(text: string): Trivia {
	return { kind: "blockComment", text };
}

function touchingTokens(left: string, right: string) {
	const root = cstTree("return value\n");
	const statement = root.body.body[0]!;
	assert(statement.type === "Return");
	const value = statement.values[0]!.node;
	assert(value.type === "Global");
	owned(statement.keyword).text = left;
	owned(statement.keyword).trailing = [];
	owned(value.name).leading = [];
	owned(value.name).text = right;
	owned(value.name).trailing = [];
	return { left: statement.keyword, right: value.name, root, value };
}

describe("print", () => {
	describe(printCst, () => {
		it("should print the supplied token spelling and trivia", ({ expect }) => {
			expect.assertions(1);

			const root = numberNode();
			owned(root.token).leading = [{ kind: "comment", text: "-- value\n" }];
			owned(root.token).trailing = [{ kind: "whitespace", text: "\n" }];

			expect(printCst(root)).toBe("-- value\n1\n");
		});
	});

	describe("recorded CST output", () => {
		it.for(Object.keys(cst))(
			"should preserve every source byte in fixture %#",
			(source, { expect }) => {
				expect.assertions(1);

				expect(printCst(cstTree(source))).toBe(source);
			},
		);

		it.for([
			{
				expected: "-- header\nreturn 2\n",
				index: 0,
				preserveLeading: true,
				source: "-- header\nlocal boilerplate = 1\nreturn 2\n",
			},
			{
				expected: "--[[c]] \nlocal y = 2\n",
				index: 0,
				preserveLeading: true,
				source: "--[[c]] local x = 1\nlocal y = 2\n",
			},
			{
				expected: "local y = 2\n",
				index: 1,
				preserveLeading: true,
				source: "local y = 2\nlocal x = 1",
			},
			{
				expected: " -- keep\nlocal y = 2\n",
				index: 0,
				preserveLeading: true,
				source: "local x = 1 -- keep\nlocal y = 2\n",
			},
			{
				expected: "local a = 1\nreturn a\n",
				index: 1,
				preserveLeading: false,
				source: "local a = 1\n-- about b\nlocal b = 2\nreturn a\n",
			},
			{
				expected: "return 2\n",
				index: 0,
				preserveLeading: true,
				source: "local a = 1\nreturn 2\n",
			},
			{
				expected: "local a = 1 -- one\nreturn a\n",
				index: 1,
				preserveLeading: true,
				source: "local a = 1 -- one\n\tlocal b = 2\nreturn a\n",
			},
		])(
			"should apply removal policy to fixture %#",
			({ expected, index, preserveLeading, source }, { expect }) => {
				expect.assertions(1);

				const root = cstTree(source);
				const target = root.body.body[index]!;

				expect(printCst(root, editFor(target, { preserveLeading, remove: true }))).toBe(
					expected,
				);
			},
		);

		it.for([
			{
				expected: "do\n\t-- c\n\tprint(x)\nend\n",
				source: "do\n\t-- c\n\tlocal x = 1\n\tprint(x)\nend\n",
			},
			{ expected: "do  end\n", source: "do local x = 1 end\n" },
			{
				expected: "do\n\n\t-- about b\n\treturn 1\nend\n",
				source: "do\n\n\t-- about b\n\tlocal b = 2\n\treturn 1\nend\n",
			},
		])(
			"should remove nested statements with their line indentation %#",
			({ expected, source }, { expect }) => {
				expect.assertions(1);

				const root = cstTree(source);
				const block = root.body.body[0]!;
				assert(block.type === "Do");

				expect(
					printCst(
						root,
						editFor(block.body.body[0]!, { preserveLeading: true, remove: true }),
					),
				).toBe(expected);
			},
		);

		it.for([
			{
				expected: "local a = 1\n\nlocal b = a -- call\nreturn b\n",
				index: 1,
				replacement: { text: "local b = a" },
				source: "local a = 1\n\nlocal b = f(a) -- call\nreturn b\n",
			},
			{
				expected: "return 1",
				index: 0,
				replacement: { preserveLeading: false, preserveTrailing: false, text: "return 1" },
				source: "-- above\nlocal dep = f(1) -- import\n",
			},
			{
				expected: "f()\n  ;(get()).x = 1\n",
				index: 1,
				replacement: { text: "  (get()).x = 1" },
				source: "f()\n_G.cfg.x = 1\n",
			},
			{
				expected: "(get()).x = 1\n",
				index: 0,
				replacement: { text: "(get()).x = 1" },
				source: "_G.cfg.x = 1\n",
			},
		])(
			"should print replacement text with its requested trivia %#",
			({ expected, index, replacement, source }, { expect }) => {
				expect.assertions(1);

				const root = cstTree(source);

				expect(printCst(root, editFor(root.body.body[index]!, replacement))).toBe(expected);
			},
		);

		it("should print a replacement subtree with the target's outer trivia", ({ expect }) => {
			expect.assertions(1);

			const root = cstTree("-- header\nlocal boilerplate = 1\nreturn 2\n");
			const replacement = numberNode();
			owned(replacement.token).text = "replacement";

			expect(printCst(root, editFor(root.body.body[0]!, replacement))).toBe(
				"-- header\nreplacement\nreturn 2\n",
			);
		});

		it("should reject replacing a node with no tokens", ({ expect }) => {
			expect.assertions(1);

			const target: CstNode = { body: [], location: numberNode().location, type: "Block" };

			expect(() => printCst(target, editFor(target, { text: "text" }))).toThrow(
				"a replaced node has no tokens",
			);
		});
	});

	describe(printCstMapped, () => {
		it("should map each nonempty token through the supplied byte-column converter", ({
			expect,
		}) => {
			expect.assertions(2);

			const { columns, source } = sourceIndex();
			const root = cstTree("return 1\n");
			const statement = root.body.body[0]!;
			assert(statement.type === "Return");
			const number = statement.values[0]!.node;
			assert(number.type === "Number");
			owned(number.token).generatedBy = "number-rule";

			expect(printCstMapped(root, { source })).toStrictEqual({
				code: "return 1\n",
				segments: [
					{ generated: { column: 0, line: 1 }, original: { column: 10, line: 1 } },
					{
						generated: { column: 7, line: 1 },
						generatedBy: "number-rule",
						original: { column: 17, line: 1 },
					},
				],
			});
			expect(columns).toStrictEqual([
				[1, 1],
				[1, 8],
			]);
		});

		it.for([
			{ attribution: { generatedBy: "rule" }, caller: "rule" },
			{ attribution: {}, caller: undefined },
		])(
			"should map multiline replacement text with caller $caller",
			({ attribution, caller }, { expect }) => {
				expect.assertions(1);

				const { source } = sourceIndex();
				const root = cstTree("return 1\n");
				const edits = editFor(root.body.body[0]!, { text: " \nreplacement\nmore" });
				edits.callerFor = () => caller;

				expect(printCstMapped(root, { edits, source })).toStrictEqual({
					code: " \nreplacement\nmore\n",
					segments: [
						{
							...attribution,
							generated: { column: 0, line: 2 },
							original: { column: 10, line: 1 },
						},
					],
				});
			},
		);

		it("should map a token with the given attribution in place of its own", ({ expect }) => {
			expect.assertions(1);

			const { source } = sourceIndex();
			const root = cstTree("return 1\n");
			const { origin } = root.eof;
			const printed = printCstMapped(root, {
				attribution: () => ({ generatedBy: "rule", origin }),
				source,
			});

			expect(
				printed.segments.map(({ generatedBy, original }) => [generatedBy, original.line]),
			).toStrictEqual([
				["rule", origin!.beginLine],
				["rule", origin!.beginLine],
			]);
		});

		it("should print the given trivia in place of the token's own", ({ expect }) => {
			expect.assertions(2);

			const { source } = sourceIndex();
			const root = cstTree("return 1\n");
			const statement = root.body.body[0]!;
			assert(statement.type === "Return");
			const trivia = new Map<Token, TokenTrivia>([
				[
					statement.keyword,
					{
						leading: [blockComment("--[[x]]")],
						trailing: [{ kind: "whitespace", text: "\t" }],
					},
				],
			]);
			const { code, segments } = printCstMapped(root, { source, trivia });

			expect(code).toBe("--[[x]]return\t1\n");
			expect(segments[1]!.generated).toStrictEqual({ column: 14, line: 1 });
		});

		it.for<{ expected: string; replacement: Replacement; type: string }>([
			{ expected: "--[[new]]nil--[[end]]", replacement: { text: "nil" }, type: "text" },
			{ expected: "--[[new]]1--[[end]]", replacement: numberNode(), type: "node" },
			{
				expected: "--[[new]]--[[end]]",
				replacement: { preserveLeading: true, remove: true },
				type: "removal",
			},
		])(
			"should print the given trivia around a $type replacement",
			({ expected, replacement }, { expect }) => {
				expect.assertions(1);

				const { source } = sourceIndex();
				const root = cstTree("return 1\n");
				const statement = root.body.body[0]!;
				assert(statement.type === "Return");
				const value = statement.values[0]!.node;
				assert(value.type === "Number");
				const trivia = new Map([
					[statement.keyword, { leading: [blockComment("--[[new]]")], trailing: [] }],
					[value.token, { leading: [], trailing: [blockComment("--[[end]]")] }],
				]);
				const edits = editFor(statement, replacement);

				expect(printCstMapped(root, { edits, source, trivia }).code).toBe(expected);
			},
		);

		it("should separate a hole's braces when the given trivia leaves none", ({ expect }) => {
			expect.assertions(1);

			const { source } = sourceIndex();
			const table = { ...numberNode(), token: numberToken("{}") };
			const open = { ...numberToken("`a{"), trailing: [blockComment("--[[x]]")] };
			const interpolation = {
				location: table.location,
				parts: [open, table, numberToken("}`")],
				type: "InterpString",
			} satisfies CstInterpString;
			const statement = {
				expr: interpolation,
				location: table.location,
				type: "ExprStat",
			} satisfies CstStat;
			const root = { ...cstTree("return 1\n"), body: blockOf(statement) };
			const trivia = new Map([[open, { leading: [], trailing: [] }]]);

			expect(printCstMapped(root, { source, trivia }).code).toBe("`a{ {}}`");
		});

		it("should omit mappings for tokens without source origins and replacements", ({
			expect,
		}) => {
			expect.assertions(2);

			const { source } = sourceIndex();
			const root = cstTree("return 1\n");
			const statement = root.body.body[0]!;
			assert(statement.type === "Return");
			delete owned(statement.keyword).origin;
			const number = statement.values[0]!.node;
			assert(number.type === "Number");
			delete owned(number.token).origin;

			expect(printCstMapped(root, { source }).segments).toStrictEqual([]);
			expect(
				printCstMapped(root, { edits: editFor(statement, { text: "replacement" }), source })
					.segments,
			).toStrictEqual([]);
		});
	});

	describe("own trivia of a replacement", () => {
		it("should print the trivia of the replacement and not that of the target", ({
			expect,
		}) => {
			expect.assertions(2);

			const root = cstTree("local a = 1 -- one\n\tlocal b = 2\nreturn a\n");
			const [first, second] = root.body.body;
			const dropped = ownEditFor(first!, blockOf());
			const moved = ownEditFor(first!, blockOf(second!));

			expect(printCst(root, dropped)).toBe("\tlocal b = 2\nreturn a\n");
			expect(printCst(root, moved)).toBe("\tlocal b = 2\n\tlocal b = 2\nreturn a\n");
		});
	});

	describe("token trivia", () => {
		it("should print the registered trivia around a token", ({ expect }) => {
			expect.assertions(1);

			const root = cstTree("return value\n");
			const statement = root.body.body[0]!;
			assert(statement.type === "Return");
			const slots = {
				leading: [blockComment("--[[a]]")],
				trailing: [blockComment("--[[b]]")],
			};

			expect(printCst(root, slotsFor(statement.keyword, slots))).toBe(
				"--[[a]]return--[[b]]value\n",
			);
		});

		it("should print the registered trivia of a replaced node", ({ expect }) => {
			expect.assertions(1);

			const root = cstTree("local x = 1 -- keep\nlocal y = 2\n");
			const target = root.body.body[0]!;
			assert(target.type === "Local");
			const value = target.values[0]!.node;
			assert(value.type === "Number");
			const edits = {
				...editFor(target, { text: "g()" }),
				tokenSlotsFor: slotsFor(value.token, { trailing: [] }).tokenSlotsFor,
			};

			expect(printCst(root, edits)).toBe("g()local y = 2\n");
		});
	});

	describe("token texts", () => {
		it("should print a token's text between its own trivia", ({ expect }) => {
			expect.assertions(2);

			const root = cstTree("_G.cfg.x = 1\n");
			const field = assignedField(root);

			expect(printCst(root, renamedIndex(field))).toBe("_G.cfg.count = 1\n");
			expect(field.index.text).toBe("x");
		});

		it("should map a token's text to the token's own origin", ({ expect }) => {
			expect.assertions(2);

			const { source } = sourceIndex();
			const root = cstTree("_G.cfg.x = 1\n");
			const edits = renamedIndex(assignedField(root));
			const { segments } = printCstMapped(root, { edits, source });

			expect(segments[4]).toStrictEqual({
				generated: { column: 7, line: 1 },
				original: { column: 17, line: 1 },
			});
			expect(segments[5]!.generated).toStrictEqual({ column: 13, line: 1 });
		});

		it("should print a replaced node over its tokens' texts", ({ expect }) => {
			expect.assertions(1);

			const root = cstTree("_G.cfg.x = 1\n");
			const field = assignedField(root);

			expect(printCst(root, renamedIndex(field, { text: "other" }))).toBe("other = 1\n");
		});
	});

	describe("statement replacement boundaries", () => {
		it.for([
			{ expected: "  \n(get()).x = 1\n", text: "  " },
			{ expected: "f();\n(get()).x = 1\n", text: "f();" },
			{ expected: "f();  \n(get()).x = 1\n", text: "f();  " },
		])(
			"should separate a statement following replacement $text",
			({ expected, text }, { expect }) => {
				expect.assertions(1);

				const root = cstTree("f()\n_G.cfg.x = 1\n");
				const replacements = new Map<CstNode, Replacement>([
					[root.body.body[0]!, { text }],
					[root.body.body[1]!, { text: "(get()).x = 1" }],
				]);
				const edits = editsFor(replacements);

				expect(printCst(root, edits)).toBe(expected);
			},
		);
	});

	describe("printer state across empty tokens", () => {
		it("should retain the last nonempty token before a parenthesized statement", ({
			expect,
		}) => {
			expect.assertions(1);

			const root = terminatedCall();
			const middle = root.body.body[1]!;
			assert(middle.type === "Local");
			const value = middle.values[0]!.node;
			assert(value.type === "Number");
			for (const token of [
				middle.keyword,
				middle.variables[0]!.node.name,
				middle.equals!,
				value.token,
			]) {
				owned(token).text = "";
			}

			expect(printCst(root, editFor(root.body.body[2]!, { text: "(get()).x = 1" }))).toBe(
				"f();\n   \n(get()).x = 1\n",
			);
		});

		it("should retain a semicolon across an empty text replacement", ({ expect }) => {
			expect.assertions(1);

			const root = terminatedCall();
			const replacements = new Map<CstNode, Replacement>([
				[root.body.body[1]!, { text: "" }],
				[root.body.body[2]!, { text: "(get()).x = 1" }],
			]);
			const edits = editsFor(replacements);

			expect(printCst(root, edits)).toBe("f();\n\n(get()).x = 1\n");
		});

		it("should propagate a constructed block's printed predecessor to its enclosing statement", ({
			expect,
		}) => {
			expect.assertions(1);

			const root = cstTree("f()\n_G.cfg.x = 1\n");
			const replacement = cstTree("local x = 1\n").body;
			const replacements = new Map<CstNode, Replacement>([
				[root.body.body[0]!, replacement],
				[root.body.body[1]!, { text: "(get()).x = 1" }],
			]);
			const edits = editsFor(replacements);

			expect(printCst(root, edits)).toBe("local x = 1\n\n;(get()).x = 1\n");
		});

		it("should preserve whitespace around replacement text inside an already-started statement", ({
			expect,
		}) => {
			expect.assertions(1);

			const root = cstTree("return 1\n");
			const returned = root.body.body[0]!;
			assert(returned.type === "Return");

			expect(printCst(root, editFor(returned.values[0]!.node, { text: " 2 " }))).toBe(
				"return  2 \n",
			);
		});

		it("should omit source mappings for empty replacement text", ({ expect }) => {
			expect.assertions(1);

			const root = cstTree("return 1\n");
			const { source } = sourceIndex();

			expect(
				printCstMapped(root, { edits: editFor(root.body.body[0]!, { text: "" }), source }),
			).toStrictEqual({ code: "\n", segments: [] });
		});

		it.for([
			{
				expected: "--[[keep\ncomment]]\nreturn 2\n",
				index: 0,
				source: "local x = 1--[[keep\ncomment]]\nreturn 2\n",
			},
			{ expected: "f() \n", index: 1, source: "f() local x = 1\n" },
		])(
			"should preserve comments and line endings around removed statements %#",
			({ expected, index, source }, { expect }) => {
				expect.assertions(1);

				const root = cstTree(source);

				expect(
					printCst(
						root,
						editFor(root.body.body[index]!, { preserveLeading: true, remove: true }),
					),
				).toBe(expected);
			},
		);
	});

	describe("block replacement boundaries", () => {
		it("should separate a parenthesized statement that opens a block from the statement before the block", ({
			expect,
		}) => {
			expect.assertions(1);

			const root = cstTree("f()\n_G.cfg.x = 1\n");
			const inner = cstTree("_G.cfg.x = 1\n").body.body[0]!;
			const edits = editsFor(
				new Map<CstNode, Replacement>([
					[inner, { preserveTrailing: false, text: "(c)()" }],
					[root.body.body[1]!, blockOf(inner)],
				]),
			);

			expect(printCst(root, edits)).toBe("f()\n;(c)()\n");
		});

		it("should carry the preceding statement through nested block replacements", ({
			expect,
		}) => {
			expect.assertions(1);

			const root = cstTree("f()\n_G.cfg.x = 1\n");
			const middle = cstTree("_G.cfg.x = 1\n").body.body[0]!;
			const inner = cstTree("_G.cfg.x = 1\n").body.body[0]!;
			const edits = editsFor(
				new Map<CstNode, Replacement>([
					[inner, { preserveTrailing: false, text: "(c)()" }],
					[middle, blockOf(inner)],
					[root.body.body[1]!, blockOf(middle)],
				]),
			);

			expect(printCst(root, edits)).toBe("f()\n;(c)()\n\n");
		});

		it("should not separate a block that replaces the first statement", ({ expect }) => {
			expect.assertions(1);

			const root = cstTree("_G.cfg.x = 1\n");
			const inner = cstTree("_G.cfg.x = 1\n").body.body[0]!;
			const edits = editsFor(
				new Map<CstNode, Replacement>([
					[inner, { preserveTrailing: false, text: "(c)()" }],
					[root.body.body[0]!, blockOf(inner)],
				]),
			);

			expect(printCst(root, edits)).toBe("(c)()\n");
		});

		it("should not separate the first statement after then and else", ({ expect }) => {
			expect.assertions(1);

			const root = cstTree(
				"local x = 1\nif local x = f() then\n\tprint(x)\nelse\n\tprint(x)\nend\n",
			);
			const branch = root.body.body[1]!;
			assert(branch.type === "If");
			const edits = editsFor(
				new Map<CstNode, Replacement>([
					[branch.body.body[0]!, { text: "(c)()" }],
					[branch.elseBody!.body[0]!, { text: "(d)()" }],
				]),
			);

			expect(printCst(root, edits)).toBe(
				"local x = 1\nif local x = f() then\n\t(c)()\nelse\n\t(d)()\nend\n",
			);
		});

		it("should not separate the first statement after do", ({ expect }) => {
			expect.assertions(1);

			const root = cstTree("local x = 1\ndo\n\tlocal x = 2\n\tprint(x)\nend\nreturn x + x\n");
			const block = root.body.body[1]!;
			assert(block.type === "Do");

			expect(printCst(root, editFor(block.body.body[0]!, { text: "(c)()" }))).toBe(
				"local x = 1\ndo\n\t(c)()\n\tprint(x)\nend\nreturn x + x\n",
			);
		});

		it.for([
			{
				expected: "f()\n\n;(c)()\n",
				index: 1,
				source: "f()\nlocal y = 1\n_G.cfg.x = 1\n",
			},
			{ expected: "\n(c)()\n", index: 0, source: "local y = 1\n_G.cfg.x = 1\n" },
		])(
			"should not count an empty block as a preceding statement %#",
			({ expected, index, source }, { expect }) => {
				expect.assertions(1);

				const root = cstTree(source);
				const edits = editsFor(
					new Map<CstNode, Replacement>([
						[root.body.body[index + 1]!, { text: "(c)()" }],
						[root.body.body[index]!, blockOf()],
					]),
				);

				expect(printCst(root, edits)).toBe(expected);
			},
		);
	});

	describe("touching tokens", () => {
		it.for([
			{ expected: "nil then", left: "nil", right: "then" },
			{ expected: "- -", left: "-", right: "-" },
			{ expected: "a..b", left: "a..", right: "b" },
		])(
			"should print $left and $right as $expected",
			({ expected, left, right }, { expect }) => {
				expect.assertions(1);

				expect(printCst(touchingTokens(left, right).root)).toBe(expected);
			},
		);

		it.for([
			{ close: "`", expected: "`a{ {`", expression: "{", open: "`a{" },
			{ close: "}`", expected: "`a{x}`", expression: "x", open: "`a{" },
			{ close: "}`", expected: " b{ {}`", expression: "{", open: " b{" },
			{ close: "}`", expected: "`a{ {}`", expression: "{", open: "`a{ " },
			{ close: "}`", expected: "`{--[[c]]{}`", expression: "{", open: "`{--[[c]]" },
		])(
			"should print the interpolation $expected",
			({ close, expected, expression, open }, { expect }) => {
				expect.assertions(1);

				const { value } = touchingTokens("", expression);
				const interpolation = {
					location: value.location,
					parts: [numberToken(open), value, numberToken(close)],
					type: "InterpString",
				} satisfies CstNode;

				expect(printCst(interpolation)).toBe(expected);
			},
		);

		it("should print the trivia of an interpolation hole without another space", ({
			expect,
		}) => {
			expect.assertions(1);

			const { value } = touchingTokens("", "{");
			const open = numberToken("`a{");
			owned(open).trailing = [{ kind: "whitespace", text: " " }];
			const interpolation = {
				location: value.location,
				parts: [open, value, numberToken("}`")],
				type: "InterpString",
			} satisfies CstNode;

			expect(printCst(interpolation)).toBe("`a{ {}`");
		});

		it("should leave folded interpolation text touching its segments", ({ expect }) => {
			expect.assertions(1);

			const { value } = touchingTokens("", "");
			const interpolation = {
				location: value.location,
				parts: ["`a", "5", "s-", "-", "`"].map(numberToken),
				type: "InterpString",
			} satisfies CstNode;

			expect(printCst(interpolation)).toBe("`a5s--`");
		});

		it("should keep a minus apart from a comment", ({ expect }) => {
			expect.assertions(1);

			const { right, root } = touchingTokens("-", "a");
			owned(right).leading = [{ kind: "blockComment", text: "--[[c]]" }];

			expect(printCst(root)).toBe("- --[[c]]a");
		});

		it("should keep words apart across an empty token", ({ expect }) => {
			expect.assertions(1);

			const { left, right, root } = touchingTokens("nil", "");
			owned(left).trailing = [{ kind: "whitespace", text: "" }];
			owned(right).trailing = [{ kind: "whitespace", text: "" }];
			const following = cstTree("return value\n").body.body[0]!;
			owned(root.body.body).push(owned(following));

			expect(printCst(root)).toBe("nil return value\n");
		});

		it("should map a separated token past the inserted space", ({ expect }) => {
			expect.assertions(2);

			const { source } = sourceIndex();
			const { code, segments } = printCstMapped(touchingTokens("nil", "then").root, {
				source,
			});

			expect(code).toBe("nil then");
			expect(segments.map(({ generated }) => generated)).toStrictEqual([
				{ column: 0, line: 1 },
				{ column: 4, line: 1 },
			]);
		});

		it("should map separated replacement text past the inserted space", ({ expect }) => {
			expect.assertions(2);

			const { source } = sourceIndex();
			const { root, value } = touchingTokens("return", "value");
			const edits = editFor(value, { text: "nil" });
			const { code, segments } = printCstMapped(root, { edits, source });

			expect(code).toBe("return nil");
			expect(segments[1]!.generated).toStrictEqual({ column: 7, line: 1 });
		});
	});
});
