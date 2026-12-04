import { describe, expectTypeOf, it } from "vitest";

import { createTemporaryDirectory } from "./integration.ts";

describe("integration entry point types", () => {
	it("should take a prefix and optional files and return the directory", () => {
		expectTypeOf(createTemporaryDirectory).toBeCallableWith("prefix-");
		expectTypeOf(createTemporaryDirectory).toBeCallableWith("prefix-", { "a.txt": "a" });
		expectTypeOf(createTemporaryDirectory).returns.toEqualTypeOf<string>();
	});
});
