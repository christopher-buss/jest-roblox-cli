import { describe, it } from "vitest";

import { compileGlobs } from "./picomatch-cache.ts";

describe(compileGlobs, () => {
	it("should match with the given options", ({ expect }) => {
		expect.assertions(3);

		expect(compileGlobs(["**/*.luau"])("src/a.luau")).toBeTrue();
		expect(compileGlobs(["*.luau"])("src/a.luau")).toBeFalse();
		expect(compileGlobs(["*.luau"], { matchBase: true })("src/a.luau")).toBeTrue();
	});

	it("should return the same matcher for the same patterns and options", ({ expect }) => {
		expect.assertions(2);

		const first = compileGlobs(["**/*.spec.luau"], { contains: true });

		expect(compileGlobs(["**/*.spec.luau"], { contains: true })).toBe(first);
		expect(compileGlobs(["**/*.spec.luau"])).not.toBe(first);
	});
});
