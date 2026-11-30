import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	readLuauTree,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/integration/lute-harness.ts";

const HARNESS = readHarness("per-test-coverage");
const STUBBED = stubbedModules(HARNESS);
const MODULE_SOURCE = readLuauTree("per-test-coverage.luau", STUBBED);

describe("per-test coverage hook under lute", () => {
	it("should pass the per-test coverage harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("per-test-cov-", script)).toContain("ALL OK");
	});
});
