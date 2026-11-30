import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	readLuauTree,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/integration/lute-harness.ts";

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
