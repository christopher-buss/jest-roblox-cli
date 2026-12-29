import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { inlineModule, readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const PROTOCOL_SOURCE = readLuauModule("protocol.luau");
const MODULE_SOURCE = readLuauModule("staging/materializer.luau").replace(
	'require("../protocol")',
	() => inlineModule(PROTOCOL_SOURCE),
);
const HARNESS = readHarness("materializer");

describe("workspace materializer under lute", () => {
	it("should pass the materializer harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, {
			__MODULE__: MODULE_SOURCE,
			__PROTOCOL_MODULE__: PROTOCOL_SOURCE,
		});

		expect(spawnHarness("materializer-", script)).toContain("ALL OK");
	});
});
