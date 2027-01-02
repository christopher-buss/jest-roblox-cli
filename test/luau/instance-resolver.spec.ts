import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const MODULE_SOURCE = readLuauModule("instance-resolver.luau");
const HARNESS = readHarness("instance-resolver");

describe("instance resolver under lute", () => {
	it("should pass the instance-resolver harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("instance-resolver-", script)).toContain("ALL OK");
	});
});
