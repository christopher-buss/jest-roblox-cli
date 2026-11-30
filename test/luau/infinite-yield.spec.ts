import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	readLuauTree,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/integration/lute-harness.ts";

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
