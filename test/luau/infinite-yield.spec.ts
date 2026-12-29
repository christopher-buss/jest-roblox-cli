import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";
import { readLuauTree } from "#test/helpers/workspace/luau-source.ts";

const HARNESS = readHarness("infinite-yield");
const STUBBED = stubbedModules(HARNESS);
const MODULE_SOURCE = readLuauTree("infinite-yield.luau", STUBBED);

describe("infinite-yield watchdog under lute", () => {
	it("should pass the infinite-yield harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("infinite-yield-", script)).toContain("ALL OK");
	});
});
