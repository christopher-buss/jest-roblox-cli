import { fromAny, fromPartial } from "@total-typescript/shoehorn";

import { assert } from "vitest";

import type { AstStatBlock } from "#src/ast-types.ts";
import type { Built, CstRoot } from "#src/cst/cst.ts";
import type { CstParseResult } from "#src/cst/materialize.ts";
import { printCst } from "#src/cst/print.ts";
import type { CstParseOptions, LuauParser } from "#src/parser.ts";
import { owned } from "#test/helpers/unit/cst";
import ast from "../../fixtures/trees/ast.json" with { type: "json" };
import cst from "../../fixtures/trees/cst.json" with { type: "json" };
import rawAst from "../../fixtures/trees/raw-ast.json" with { type: "json" };
import rawCst from "../../fixtures/trees/raw-cst.json" with { type: "json" };

export function astTree(source: string): AstStatBlock & JSONObject {
	const trees: Readonly<Record<string, AstStatBlock & JSONObject>> = fromAny(ast);
	const tree = trees[source];
	assert(tree !== undefined, `missing AST fixture for ${source}`);
	return structuredClone(tree);
}

export function cstTree(source: string): Built<CstRoot> {
	const trees: Readonly<Record<string, CstRoot>> = fromAny(cst);
	const tree = trees[source];
	assert(tree !== undefined, `missing CST fixture for ${source}`);
	return owned(structuredClone(tree));
}

export function printTree(tree: CstRoot): string {
	return printCst(tree);
}

export function rawTree(source: string, kind: "ast" | "cst"): string {
	const trees: Readonly<Record<string, string>> = kind === "ast" ? rawAst : rawCst;
	const tree = trees[source];
	assert(tree !== undefined, `missing ${kind} payload for ${source}`);
	return tree;
}

export function fixtureCstParser(): LuauParser {
	return fromPartial({
		parseCst: ({ source }: CstParseOptions): CstParseResult => {
			return { ok: true, root: cstTree(source) };
		},
	});
}
