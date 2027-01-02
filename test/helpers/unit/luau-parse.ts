import type { AstExpr, AstStatBlock, AstStatIf } from "@isentinel/luau-ast/ast";
import { loadLuauParser } from "@isentinel/luau-ast/parser";

const parser = loadLuauParser();

export function parseLuau(source: string): AstStatBlock {
	const parsed = parser.parse(source);
	if (!parsed.ok) {
		throw new Error(parsed.errors.join("; "));
	}

	return parsed.root;
}

export function ifIn(block: AstStatBlock, index: number): AstStatIf {
	const statement = block.body[index];
	if (statement?.type !== "AstStatIf") {
		throw new Error(`statement ${String(index + 1)} is not an if`);
	}

	return statement;
}

export function conditionOf(expression: string): AstExpr {
	return ifIn(parseLuau(`local x, y\nif ${expression} then end\n`), 1).condition;
}
