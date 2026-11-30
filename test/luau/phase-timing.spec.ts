import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	readLuauModule,
	spawnHarness,
} from "#test/helpers/integration/lute-harness.ts";

const MODULE_SOURCE = readLuauModule("phase-timing.luau");
const HARNESS = readHarness("phase-timing");

describe("shared phase-timing builder under lute", () => {
	it("should pass the phase-timing harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("phase-timing-", script)).toContain("ALL OK");
	});
});
