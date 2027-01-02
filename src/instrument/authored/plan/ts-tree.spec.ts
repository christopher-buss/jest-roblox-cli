import { describe, it } from "vitest";

import { readTsTree } from "./ts-tree.ts";

function lines(...source: Array<string>): string {
	return `${source.join("\n")}\n`;
}

function textOf(source: string, range: { end: number; start: number }): string {
	return source.slice(range.start, range.end);
}

describe(readTsTree, () => {
	it("should list the children of a node in source order", ({ expect }) => {
		expect.assertions(2);

		const tree = readTsTree(lines("f();", "const a = 1;"));
		const children = tree.childrenOf(tree.program);

		expect(children.map((child) => child.type)).toStrictEqual([
			"ExpressionStatement",
			"VariableDeclaration",
		]);
		expect(tree.childrenOf(children[1]!).map((child) => child.type)).toStrictEqual([
			"VariableDeclarator",
		]);
	});

	it("should leave decorators and type annotations out of the children", ({ expect }) => {
		expect.assertions(2);

		const tree = readTsTree(lines("@track(() => 1)", "class Box {}", "const a: number = 1;"));
		const [box, declaration] = tree.childrenOf(tree.program);
		const [declarator] = tree.childrenOf(declaration!);

		expect(tree.childrenOf(box!).map((child) => child.type)).toStrictEqual([
			"Identifier",
			"ClassBody",
		]);
		expect(tree.childrenOf(declarator!).map((child) => child.type)).toStrictEqual([
			"Identifier",
			"Literal",
		]);
	});

	it("should read the range each cov ignore directive covers, empty at the end of an if without else", ({
		expect,
	}) => {
		expect.assertions(2);

		const source = lines(
			"// cov ignore next",
			"/* note */ f();",
			"/* cov ignore if */",
			"if (a) { g(); } else { h(); }",
			"// cov ignore else",
			"if (b) { g(); } else if (c) { h(); } else { i(); }",
			"// cov ignore else",
			"if (d) g();",
			"// cov ignore if",
			"j();",
			"// cov ignore something",
			"k();",
			"// cov ignore next",
		);

		const { ignoredRanges } = readTsTree(source);

		expect(ignoredRanges.map((range) => textOf(source, range))).toStrictEqual([
			"f();",
			"{ g(); }",
			"{ i(); }",
			"",
		]);
		expect(ignoredRanges[3]!.start).toBe(source.indexOf("g();\n// cov ignore if") + 4);
	});
});
