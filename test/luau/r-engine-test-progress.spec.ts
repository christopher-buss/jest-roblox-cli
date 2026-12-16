import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	readLuauTree,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";

const HARNESS = readHarness("r-engine-test-progress");
const MODULE_SOURCE = readLuauTree("r-engine-test-progress.luau", stubbedModules(HARNESS));

describe("r-engine progress without a working host clock", () => {
	it("should report simulated file results with an absent or failing clock", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("r-engine-progress-", script)).toContain("ALL OK");
	});
});
