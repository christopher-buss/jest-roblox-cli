import { describe, it } from "vitest";

import {
	bundleHarness,
	fillPlaceholders,
	readHarness,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";
import { readLuauTree } from "#test/helpers/workspace/luau-source.ts";

const HARNESS = readHarness("result-budget");
const STUBBED = stubbedModules(HARNESS);
const MODULE_SOURCE = readLuauTree("staging/result-budget.luau", STUBBED);

describe("workspace result budget under lute", () => {
	it("should pass the result-budget harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("result-budget-", script)).toContain("ALL OK");
	});

	it("should pass the harness assertions when weld bundles the module", ({ expect, task }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, {
			__MODULE__: 'return require("./staging/result-budget")',
		});

		const bundled = bundleHarness(script, task.timeout);

		expect(spawnHarness("result-budget-bundle-", bundled)).toContain("ALL OK");
	});
});
