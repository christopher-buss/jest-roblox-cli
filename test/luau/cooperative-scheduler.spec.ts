import { describe, it } from "vitest";

import { fillPlaceholders, readHarness, spawnHarness } from "#test/helpers/luau/lute-harness.ts";
import { readLuauModule } from "#test/helpers/workspace/luau-source.ts";

const HOOK_SOURCE = readLuauModule("circus-hook.luau");
const MODULE_SOURCE = readLuauModule("cooperative-scheduler.luau");
const HARNESS = readHarness("cooperative-scheduler");

describe("cooperative scheduling under lute", () => {
	it("should yield between completed tests while preserving hooks and run ownership", ({
		expect,
	}) => {
		expect.assertions(1);

		const source = fillPlaceholders(HARNESS, {
			__HOOK__: HOOK_SOURCE,
			__MODULE__: MODULE_SOURCE,
		});

		expect(spawnHarness("cooperative-scheduler-", source)).toContain("ALL OK");
	});
});
