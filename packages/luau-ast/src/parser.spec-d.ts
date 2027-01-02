import { describe, expectTypeOf, it } from "vitest";

import type { Built, CstBlock, CstExpr } from "./cst/cst.ts";
import type { CstParseResult } from "./cst/materialize.ts";
import type {
	CstParseOptions,
	LuauParser,
	ParseFailure,
	ParseResult,
	ParseSuccess,
} from "./parser.ts";
import { loadLuauParser } from "./parser.ts";

describe("parser interface", () => {
	it("should separate success and diagnostics while retaining snippet types", () => {
		expectTypeOf(loadLuauParser).returns.toEqualTypeOf<LuauParser>();
		expectTypeOf<Extract<ParseResult, { ok: true }>>().toEqualTypeOf<ParseSuccess>();
		expectTypeOf<Extract<ParseResult, { ok: false }>>().toEqualTypeOf<ParseFailure>();
		expectTypeOf<LuauParser["parseCst"]>().toEqualTypeOf<
			(options: CstParseOptions) => CstParseResult
		>();
		expectTypeOf<LuauParser["constructExpression"]>().returns.toEqualTypeOf<Built<CstExpr>>();
		expectTypeOf<LuauParser["constructStatements"]>().returns.toEqualTypeOf<Built<CstBlock>>();
	});
});
