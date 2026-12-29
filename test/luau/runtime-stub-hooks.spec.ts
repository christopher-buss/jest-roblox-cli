import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const MODULE_SOURCE = readLuauModule("runtime-stub-hooks.luau");
const HARNESS = readHarness("runtime-stub-hooks");

describe("runtime jest.config stubs under lute", () => {
	it("should pass the runtime-stub-hooks harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("runtime-stub-hooks-", script)).toContain("ALL OK");
	});
});
