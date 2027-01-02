import { describe, it } from "vitest";

import { formatPlaceMismatch } from "./place-mismatch.ts";

describe(formatPlaceMismatch, () => {
	it("should write what the guard writes, so a fake task can stand in for one", ({ expect }) => {
		expect.assertions(1);

		expect(formatPlaceMismatch(118)).toBe("ROBLOX_RUNNER_PLACE_MISMATCH:118");
	});
});
