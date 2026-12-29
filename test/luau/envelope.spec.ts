import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";
import { readLuauTree } from "#test/helpers/workspace/luau-source.ts";

const HARNESS = readHarness("envelope");
const STUBBED = stubbedModules(HARNESS);

describe("task envelope builder under lute", () => {
	it("should build the wire shapes the CLI reads", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, {
			__MODULE__: readLuauTree("envelope.luau", STUBBED),
		});

		expect(spawnHarness("envelope-", script)).toContain("ALL OK");
	});
});
