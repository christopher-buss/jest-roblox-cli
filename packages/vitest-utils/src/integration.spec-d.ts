import { describe, expectTypeOf, it } from "vitest";

import type { MemoryFileSystem } from "./index.ts";
import { createTemporaryDirectory, loadFixtures } from "./integration.ts";

describe("integration entry point types", () => {
	it("should take a prefix and optional files and return the directory", () => {
		expectTypeOf(createTemporaryDirectory).toBeCallableWith("prefix-");
		expectTypeOf(createTemporaryDirectory).toBeCallableWith("prefix-", { "a.txt": "a" });
		expectTypeOf(createTemporaryDirectory).returns.toEqualTypeOf<string>();
	});

	it("should take a fixture folder and return a memory file system", () => {
		expectTypeOf(loadFixtures).parameters.toEqualTypeOf<[directory: string]>();
		expectTypeOf(loadFixtures).returns.toEqualTypeOf<MemoryFileSystem>();
	});
});
