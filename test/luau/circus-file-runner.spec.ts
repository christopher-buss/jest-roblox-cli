import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";
import { readLuauTree } from "#test/helpers/workspace/luau-source.ts";

const HARNESS = readHarness("circus-file-runner");
const MODULE_SOURCE = readLuauTree("circus-file-runner.luau", stubbedModules(HARNESS));

describe("circus file runner under lute", () => {
	it("should finish each file once and keep how its run settled", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("circus-file-runner-", script)).toContain("ALL OK");
	});
});
