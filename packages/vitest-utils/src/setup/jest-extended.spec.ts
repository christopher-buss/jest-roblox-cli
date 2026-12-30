import { describe, it } from "vitest";

import { registerJestExtended, warmExpect } from "./jest-extended.ts";

describe("jest-extended", () => {
	describe(registerJestExtended, () => {
		it("should make the jest-extended matchers available", ({ expect }) => {
			expect.assertions(2);

			registerJestExtended();

			expect([1, 2]).toBeArrayOfSize(2);
			expect("vitest").toStartWith("vi");
		});
	});

	describe(warmExpect, () => {
		it("should leave the assertion count unchanged", ({ expect }) => {
			expect.assertions(1);

			warmExpect(expect);

			expect(expect.getState().assertionCalls).toBe(0);
		});
	});
});
