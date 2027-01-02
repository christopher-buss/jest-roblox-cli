import { describe, it } from "vitest";

import { resolveBootTimeout } from "./boot-timeout.ts";

describe(resolveBootTimeout, () => {
	it.for([
		{ expected: 45_000, value: undefined },
		{ expected: 45_000, value: "" },
		{ expected: 70, value: "70" },
	])(
		"should give a boot window of $expected ms for $value",
		({ expected, value }, { expect }) => {
			expect.assertions(1);

			expect(resolveBootTimeout({ JEST_ROBLOX_STUDIO_BOOT_TIMEOUT: value })).toBe(expected);
		},
	);

	it.for(["45s", "0", "1.5"])("should reject a boot window of %j", (value, { expect }) => {
		expect.assertions(1);

		expect(() => resolveBootTimeout({ JEST_ROBLOX_STUDIO_BOOT_TIMEOUT: value })).toThrow(
			`JEST_ROBLOX_STUDIO_BOOT_TIMEOUT must be a positive integer of milliseconds, got "${value}".`,
		);
	});
});
