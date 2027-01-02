import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const MODULE_SOURCE = readLuauModule("hook-policy.luau");
const HARNESS = readHarness("hook-policy");

describe("optional hook policy under lute", () => {
	it("should pass the hook-policy harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("hook-policy-", script)).toContain("ALL OK");
	});
});
