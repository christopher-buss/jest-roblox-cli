import { describe, it } from "vitest";

import { quotaUnlockTime } from "./quota-skip.ts";

const QUOTA_STDERR = [
	"RESOURCE_EXHAUSTED: Luau task creation rate limit exceeded.",
	"  Evidence:",
	"    kind: create-quota",
	"    unlockTime: 2026-10-04T13:20:10.627Z",
].join("\n");

describe(quotaUnlockTime, () => {
	it("should name the unlock time of a quota-refused run", ({ expect }) => {
		expect.assertions(1);

		expect(quotaUnlockTime({ exitCode: 3, stderr: QUOTA_STDERR, stdout: "" })).toBe(
			"2026-10-04T13:20:10.627Z",
		);
	});

	it("should ignore a stalled task, which is also exit 3", ({ expect }) => {
		expect.assertions(1);

		expect(
			quotaUnlockTime({ exitCode: 3, stderr: "    kind: task-stall", stdout: "" }),
		).toBeUndefined();
	});

	it("should ignore a failed run that mentions the quota", ({ expect }) => {
		expect.assertions(1);

		expect(quotaUnlockTime({ exitCode: 1, stderr: QUOTA_STDERR, stdout: "" })).toBeUndefined();
	});

	it("should fall back to an unknown unlock time", ({ expect }) => {
		expect.assertions(1);

		expect(quotaUnlockTime({ exitCode: 3, stderr: "    kind: create-quota", stdout: "" })).toBe(
			"an unknown time",
		);
	});
});
