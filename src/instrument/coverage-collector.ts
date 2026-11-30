import type { ParseSuccess } from "@isentinel/luau-ast";
import type { LuauVisitor } from "@isentinel/luau-ast/visit";
import { visitBlock } from "@isentinel/luau-ast/visit";

import { createBranchCollector } from "./collect-branches.ts";
import { createFunctionCollector } from "./collect-functions.ts";
import { createStatementCollector } from "./collect-statements.ts";
import type { CollectorResult } from "./coverage-accumulator.ts";
import { createCoverageAccumulator } from "./coverage-accumulator.ts";
import { resolveCoverageIgnores } from "./coverage-ignore.ts";
import { toUtf16Columns } from "./utf-16-columns.ts";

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
