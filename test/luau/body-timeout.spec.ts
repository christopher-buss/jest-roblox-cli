import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const HARNESS = readHarness("body-timeout");

describe("body timeout under lute", () => {
	it("should fail only a test or hook that passes after its limit", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, {
			__HOOK__: readLuauModule("circus-hook.luau"),
			__MODULE__: readLuauModule("body-timeout.luau"),
		});

		expect(spawnHarness("body-timeout-", script)).toContain("ALL OK");
	});
});
