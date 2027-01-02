import { createCstEdits, printCst } from "@isentinel/luau-ast";
import { forEachCstNode, forEachToken } from "@isentinel/luau-ast/cst";
import type { CstGroup, CstRoot, Token } from "@isentinel/luau-ast/cst";

import * as fc from "fast-check";
import { assert, describe, it } from "vitest";

import { parseCst } from "#test/helpers/integration/parse-cst";

type Texts = Array<string>;

const SEED = 2042;

const literal = fc.constantFrom<Array<Texts>>(
	["a"],
	["nil"],
	["true"],
	["1"],
	["1."],
	[".5"],
	["0x1f"],
	["1e5"],
	["..."],
	['"s"'],
	["[[s]]"],
	["{", "}"],
);
const binaryOperator = fc.constantFrom(
	"+",
	"-",
	"*",
	"/",
	"//",
	"^",
	"..",
	"==",
	"~=",
	"<",
	">",
	"<=",
	">=",
	"and",
	"or",
);
const unaryOperator = fc.constantFrom("not", "-", "#");

const joinRisk = fc.constantFrom<Array<Texts>>(
	["not", "(", "a", ")"],
	["-", "(", "-", "a", ")"],
	["(", "1", ")", "..", "a"],
	["(", "1.", ")", "..", "a"],
	["(", "1.", ")", "and", "a"],
	["a", "..", "(", ".5", ")"],
	["a", "..", "(", "...", ")"],
	["{", "[", "(", "[[s]]", ")", "]", "=", "a", "}"],
	["`{", "(", "{", "}", ")", "}`"],
);

const { expression } = fc.letrec<{ expression: Texts }>((tie) => {
	const inner = tie("expression");
	return {
		expression: fc.oneof(
			{ maxDepth: 4, withCrossShrink: true },
			literal,
			{ arbitrary: joinRisk, weight: 4 },
			{
				arbitrary: inner.map((value) => {
					return ["(", ...value, ")"];
				}),
				weight: 4,
			},
			fc.tuple(inner, binaryOperator, inner).map(([left, operator, right]) => {
				return [...left, operator, ...right];
			}),
			fc.tuple(unaryOperator, inner).map(([operator, value]) => {
				return [operator, ...value];
			}),
			inner.map((value) => {
				return ["f", "(", ...value, ")"];
			}),
			fc.tuple(inner, inner).map(([key, value]) => {
				return ["{", "[", ...key, "]", "=", ...value, "}"];
			}),
			inner.map((value) => {
				return ["`{", ...value, "}`"];
			}),
			fc.tuple(inner, inner, inner).map(([test, yes, no]) => {
				return ["if", ...test, "then", ...yes, "else", ...no];
			}),
		),
	};
});

const statement = fc.oneof(
	expression.map((value) => {
		return ["a", "=", ...value];
	}),
	expression.map((value) => {
		return ["f", "(", ...value, ")"];
	}),
	fc.tuple(expression, expression).map(([test, value]) => {
		return ["if", ...test, "then", "a", "=", ...value, "end"];
	}),
	expression.map((test) => {
		return ["while", ...test, "do", "f", "(", ")", "end"];
	}),
);

const program = fc
	.array(statement, { maxLength: 3, minLength: 1 })
	.map((statements) => statements.flat());

function needsSpace(left: string, right: string): boolean {
	// `wouldJoin` here would let a fault in it hide from this test.
	return /^(?:[\w.]{2}|--|\[\[|\{\{)$/u.test(`${left.slice(-1)}${right.slice(0, 1)}`);
}

function joinTexts(texts: Texts, spaces: Iterator<boolean>): string {
	let source = "";
	let previous = "";
	for (const text of texts) {
		const isApart = needsSpace(previous, text) || spaces.next().value === true;
		source += isApart ? ` ${text}` : text;
		previous = text;
	}

	return source;
}

function groupsOf(root: CstRoot): Array<CstGroup> {
	const groups: Array<CstGroup> = [];
	forEachCstNode(root, (node) => {
		if (node.type === "Group") {
			groups.push(node);
		}
	});
	return groups;
}

function textsOf(root: CstRoot, dropped: ReadonlySet<Token> = new Set()): Texts {
	const texts: Texts = [];
	forEachToken(root, (token) => {
		if (!dropped.has(token)) {
			texts.push(token.text.trim());
		}
	});
	return texts;
}

function dropGroups(root: CstRoot, drops: Iterator<boolean>) {
	const edits = createCstEdits();
	const dropped = new Set<Token>();
	for (const group of groupsOf(root)) {
		if (drops.next().value !== true) {
			continue;
		}

		dropped.add(group.open).add(group.close);
		edits.replace({ caller: "drop", replacement: group.expr, target: group });
	}

	return { edits, wanted: textsOf(root, dropped) };
}

describe(printCst, () => {
	it("should keep the other tokens when edits drop the parentheses around expressions", async ({
		expect,
	}) => {
		expect.assertions(1);

		const choices = fc.iterator(fc.boolean());
		const keepsTokens = fc.property(
			program,
			choices,
			choices,
			fc.context(),
			(texts, spaces, drops, context) => {
				const source = joinTexts(texts, spaces);
				const root = parseCst(source);
				const { edits, wanted } = dropGroups(root, drops);
				const printed = printCst(root, edits);
				context.log(`${source} => ${printed}`);
				assert.deepEqual(textsOf(parseCst(printed)), wanted);
			},
		);

		await expect(fc.assert(keepsTokens, { seed: SEED })).resolves.toBeUndefined();
	});
});
