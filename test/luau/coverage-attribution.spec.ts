import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const MODULE_SOURCE = readLuauModule("coverage-attribution.luau");
const HARNESS = readHarness("coverage-attribution");

describe("coverage attribution under lute", () => {
	it("should pass the attribution harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("cov-attr-", script)).toContain("ALL OK");
	});
});
