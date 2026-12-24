import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	readLuauTree,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";

const HARNESS = readHarness("circus-file-runner");
const MODULE_SOURCE = readLuauTree("circus-file-runner.luau", stubbedModules(HARNESS));

describe("circus file runner under lute", () => {
	it("should finish each file once and keep how its run settled", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("circus-file-runner-", script)).toContain("ALL OK");
	});
});
