import assert from "node:assert/strict";

import type { CstParseOptions } from "../parser.ts";
import type { Built, CstBlock, CstExpr, CstNode, CstRoot } from "./cst.ts";
import { forEachToken } from "./cst.ts";
import type { CstParseResult } from "./materialize.ts";
import { ownTree } from "./write.ts";

type ParseCst = (options: CstParseOptions) => CstParseResult;

export function constructExpression(parse: ParseCst, snippet: string): Built<CstExpr> {
	const [statement] = parseSnippet(parse, `return ${snippet}`).body.body;
	assert(statement?.type === "Return", "a return snippet parsed to something else");
	const [value, extra] = statement.values;
	if (value === undefined || extra !== undefined) {
		throw new Error(`snippet is not one expression: ${snippet}`);
	}

	return detach(value.node);
}

export function constructStatements(parse: ParseCst, snippet: string): Built<CstBlock> {
	return detach(parseSnippet(parse, snippet).body);
}

function parseSnippet(parse: ParseCst, source: string): CstRoot {
	const result = parse({ fileName: "snippet", source });
	if (!result.ok) {
		throw new Error(`snippet does not parse: ${result.errors.join("; ")}`);
	}

	return result.root;
}

function detach<Node extends CstNode>(node: Node): Built<Node> {
	forEachToken(node, (token) => {
		delete ownTree(token).origin;
	});

	return ownTree(node);
}
