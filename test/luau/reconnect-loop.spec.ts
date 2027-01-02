import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const MODULE_SOURCE = readLuauModule("../plugin/src/reconnect-loop.luau");
const HARNESS = readHarness("reconnect-loop");

describe("edit-mode plugin reconnect loop under lute", () => {
	it("should pass the reconnect-loop harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("reconnect-loop-", script)).toContain("ALL OK");
	});
});
