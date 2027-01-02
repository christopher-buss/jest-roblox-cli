import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";
import { readLuauTree } from "#test/helpers/workspace/luau-source.ts";

const HARNESS = readHarness("runner-result");
const STUBBED = stubbedModules(HARNESS);
const MODULE_SOURCE = readLuauTree("runner-result.luau", STUBBED);

describe("shared runner-result builder under lute", () => {
	it("should pass the runner-result harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("runner-result-", script)).toContain("ALL OK");
	});
});
