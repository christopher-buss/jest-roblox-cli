import type { ParseSuccess } from "@isentinel/luau-ast";
import type { LuauVisitor } from "@isentinel/luau-ast/visit";
import { visitBlock } from "@isentinel/luau-ast/visit";

import { createBranchCollector } from "../collect/collect-branches.ts";
import { createFunctionCollector } from "../collect/collect-functions.ts";
import { createStatementCollector } from "../collect/collect-statements.ts";
import { toUtf16Columns } from "../collect/utf-16-columns.ts";
import type { CollectorResult } from "./accumulator.ts";
import { createCoverageAccumulator } from "./accumulator.ts";
import { resolveCoverageIgnores } from "./ignore.ts";

export function collectCoverage(
	parsed: Pick<ParseSuccess, "comments" | "root">,
	source: string,
): CollectorResult {
	const accumulator = createCoverageAccumulator();
	const ignores = resolveCoverageIgnores(parsed, source);

	visitBlock(parsed.root, {
		...createStatementCollector(accumulator, ignores),
		...createFunctionCollector(accumulator, ignores),
		...createBranchCollector(accumulator, ignores),
	} satisfies LuauVisitor);

	return toUtf16Columns(accumulator.result(), source);
}
