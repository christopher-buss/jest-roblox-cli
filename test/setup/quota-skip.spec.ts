import { describe, it } from "vitest";

import { quotaSkipNote } from "./quota-skip.ts";

const QUOTA_STDERR = [
	"RESOURCE_EXHAUSTED: Luau task creation rate limit exceeded.",
	"  Evidence:",
	"    kind: create-quota",
	"    unlockTime: 2026-10-04T13:20:10.627Z",
].join("\n");

describe(quotaSkipNote, () => {
	it("should name the unlock time of a quota-refused run", ({ expect }) => {
		expect.assertions(1);

		expect(quotaSkipNote({ exitCode: 3, stderr: QUOTA_STDERR, stdout: "" })).toBe(
			"open-cloud-quota: Roblox refused the task create until 2026-10-04T13:20:10.627Z",
		);
	});

	it("should ignore a stalled task, which is also exit 3", ({ expect }) => {
		expect.assertions(1);

		expect(
			quotaSkipNote({ exitCode: 3, stderr: "    kind: task-stall", stdout: "" }),
		).toBeUndefined();
	});

	it("should ignore a failed run that mentions the quota", ({ expect }) => {
		expect.assertions(1);

		expect(quotaSkipNote({ exitCode: 1, stderr: QUOTA_STDERR, stdout: "" })).toBeUndefined();
	});

	it("should fall back to an unknown unlock time", ({ expect }) => {
		expect.assertions(1);

		expect(quotaSkipNote({ exitCode: 3, stderr: "    kind: create-quota", stdout: "" })).toBe(
			"open-cloud-quota: Roblox refused the task create until an unknown time",
		);
	});
});
