import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	readLuauModule,
	spawnHarness,
} from "#test/helpers/luau/lute-harness.ts";

const MODULE_SOURCE = readLuauModule("package-runtime.luau");
const HARNESS = readHarness("package-runtime");

describe("package runtime binding under lute", () => {
	it("should pass the package-runtime harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, { __MODULE__: MODULE_SOURCE });

		expect(spawnHarness("package-runtime-", script)).toContain("ALL OK");
	});
});
