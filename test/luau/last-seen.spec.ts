import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	readLuauTree,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/integration/lute-harness.ts";

const HARNESS = readHarness("last-seen");
const STUBBED = stubbedModules(HARNESS);
const MODULE_SOURCE = readLuauTree("last-seen.luau", STUBBED);

describe("last-seen record under lute", () => {
	it("should pass the last-seen harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("last-seen-", script)).toContain("ALL OK");
	});
});
