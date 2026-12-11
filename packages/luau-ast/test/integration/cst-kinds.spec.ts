import { CST_NODE_KINDS } from "@isentinel/luau-ast/cst";
import type { CstNode, CstNodeKind } from "@isentinel/luau-ast/cst";

import { describe, expectTypeOf, it } from "vitest";

import wrapperSource from "../../wasm/wrapper.cpp?raw";

const BEGIN_CALL = /begin\(\s*"([A-Za-z]+)"/g;

describe("node kinds", () => {
	it("should list exactly the kinds the serializer emits", ({ expect }) => {
		expect.assertions(1);

		const emitted = new Set(
			Array.from(wrapperSource.matchAll(BEGIN_CALL), (match) => match[1]!),
		);

		expect(emitted).toStrictEqual(new Set(CST_NODE_KINDS));
	});

	it("should type the union with exactly the listed kinds", ({ expect }) => {
		expect.assertions(0);

		expectTypeOf<CstNode["type"]>().toEqualTypeOf<CstNodeKind>();
	});
});
