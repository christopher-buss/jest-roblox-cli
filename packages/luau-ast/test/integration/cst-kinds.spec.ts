import { CST_NODE_KINDS } from "@isentinel/luau-ast/cst";
import type { CstNode, CstNodeKind } from "@isentinel/luau-ast/cst";

import fs from "node:fs";
import path from "node:path";
import { describe, expectTypeOf, it } from "vitest";

const WRAPPER_SOURCE = path.join(import.meta.dirname, "..", "..", "wasm", "wrapper.cpp");
const BEGIN_CALL = /begin\(\s*"([A-Za-z]+)"/g;

describe("node kinds", () => {
	it("should list exactly the kinds the serializer emits", ({ expect }) => {
		expect.assertions(1);

		const emitted = new Set(
			Array.from(fs.readFileSync(WRAPPER_SOURCE, "utf8").matchAll(BEGIN_CALL), (match) => {
				return match[1]!;
			}),
		);

		expect(emitted).toStrictEqual(new Set(CST_NODE_KINDS));
	});

	it("should type the union with exactly the listed kinds", ({ expect }) => {
		expect.assertions(0);

		expectTypeOf<CstNode["type"]>().toEqualTypeOf<CstNodeKind>();
	});
});
