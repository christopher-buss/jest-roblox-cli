import { describe, expectTypeOf, it } from "vitest";

import { formatPlaceMismatch, PLACE_MISMATCH } from "./index.ts";

describe("unit testing entry point types", () => {
	it("should expose the fake-task wire format", () => {
		expectTypeOf(formatPlaceMismatch).toEqualTypeOf<(bootedVersion: number) => string>();
	});

	it("should expose the refusal sentinel", () => {
		expectTypeOf(PLACE_MISMATCH).toEqualTypeOf<string>();
	});
});
