import type { LuauVisitor } from "@isentinel/luau-ast/visit";

import type { CoverageAccumulator } from "../coverage/accumulator.ts";
import type { CoverageIgnores } from "../coverage/ignore.ts";

const INSTRUMENTABLE_STATEMENT_TYPES: ReadonlySet<string> = new Set([
	"AstStatAssign",
	"AstStatBlock",
	"AstStatBreak",
	"AstStatCompoundAssign",
	"AstStatContinue",
	"AstStatExpr",
	"AstStatFor",
	"AstStatForIn",
	"AstStatFunction",
	"AstStatIf",
	"AstStatLocal",
	"AstStatLocalFunction",
	"AstStatRepeat",
	"AstStatReturn",
	"AstStatWhile",
]);

export function createStatementCollector(
	accumulator: CoverageAccumulator,
	ignores: CoverageIgnores,
): Partial<LuauVisitor> {
	return {
		visitStatBlock(block): boolean {
			for (const statement of block.body) {
				if (
					!INSTRUMENTABLE_STATEMENT_TYPES.has(statement.type) ||
					ignores.covers(statement.location)
				) {
					continue;
				}

				accumulator.addStatement(statement.location);
			}

			return true;
		},
	};
}
