import { describe, it, vi } from "vitest";

import { isSeaBuild, isSeaExecutable, markSeaBuild } from "./sea.ts";

describe("sea", () => {
	describe(isSeaBuild, () => {
		it.for([
			[undefined, false],
			["false", false],
			["true", true],
		] as const)("should read JEST_ROBLOX_SEA=%s as %s", ([value, expected], { expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_SEA", value);

			expect(isSeaBuild()).toBe(expected);
		});
	});

	describe(markSeaBuild, () => {
		it("should make the process read as the SEA build", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_SEA", undefined);
			markSeaBuild();

			expect(isSeaBuild()).toBeTrue();
		});
	});

	describe(isSeaExecutable, () => {
		it("should be false for the SEA build under plain node", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_SEA", "true");

			expect(isSeaExecutable()).toBeFalse();
		});
	});
});
