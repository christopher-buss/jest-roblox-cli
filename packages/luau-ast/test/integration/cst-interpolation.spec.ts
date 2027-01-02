import { isToken, printCst } from "@isentinel/luau-ast";
import type { CstInterpString, CstRoot } from "@isentinel/luau-ast/cst";

import * as fc from "fast-check";
import { assert, describe, it } from "vitest";

import { parseCst } from "#test/helpers/integration/parse-cst";

const SEED = 2042;

const literalText = fc
	.array(
		fc.constantFrom(
			"a",
			"}",
			"é",
			" ",
			"--",
			"--[[",
			String.raw`\{`,
			"\\`",
			String.raw`\u{41}`,
			"\\\n",
			"\\z\n ",
		),
		{ maxLength: 4 },
	)
	.map((pieces) => pieces.join(""));
const trivia = fc
	.array(
		fc.constantFrom(
			" ",
			"\n",
			"-- {\n",
			"-- }\n",
			"-- `\"'\n",
			"--[[ { ]]",
			"--[=[ } ]] \n ]=]",
			"--[[`]]",
		),
		{ maxLength: 3 },
	)
	.map((pieces) => pieces.join(""));
const value = fc.constantFrom("a", "({})", "f({ b = 1 })", "`{a}`", '"}"', "[[{]]");
const hole = fc.record({ after: trivia, before: trivia, next: literalText, value });

function interpolationOf(root: CstRoot): CstInterpString {
	const [statement] = root.body.body;
	assert(statement?.type === "Local");
	const interpolation = statement.values[0]?.node;
	assert(interpolation?.type === "InterpString");
	return interpolation;
}

describe(parseCst, () => {
	it("should end each segment of an interpolated string at its delimiters", async ({
		expect,
	}) => {
		expect.assertions(1);

		const holdsSegments = fc.property(
			literalText,
			fc.array(hole, { maxLength: 3, minLength: 1 }),
			(first, holes) => {
				const texts = [first, ...holes.map(({ next }) => next)];
				const segments = `\`${texts.join("{\0}")}\``.split("\0");
				const source = segments.reduce((printed, segment, index) => {
					const { after, before, value: expression } = holes[index - 1]!;
					return `${printed}${before}${expression}${after}${segment}`;
				});
				const root = parseCst(`local s = ${source}\n`);
				const tokens = interpolationOf(root).parts.filter((part) => isToken(part));

				assert.deepEqual(
					tokens.map(({ text }) => text),
					segments,
				);
				assert.equal(printCst(root), `local s = ${source}\n`);
			},
		);

		await expect(fc.assert(holdsSegments, { seed: SEED })).resolves.toBeUndefined();
	});
});
