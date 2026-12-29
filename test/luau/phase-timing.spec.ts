import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const MODULE_SOURCE = readLuauModule("phase-timing.luau");
const HARNESS = readHarness("phase-timing");

describe("shared phase-timing builder under lute", () => {
	it("should pass the phase-timing harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("phase-timing-", script)).toContain("ALL OK");
	});
});
