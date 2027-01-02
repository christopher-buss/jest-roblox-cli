import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";
import { readLuauTree } from "#test/helpers/workspace/luau-source.ts";

const HARNESS = readHarness("bail");
const STUBBED = stubbedModules(HARNESS);
const MODULE_SOURCE = readLuauTree("staging/bail.luau", STUBBED);

describe("workspace bail signal under lute", () => {
	it("should pass the bail harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("bail-", script)).toContain("ALL OK");
	});
});
