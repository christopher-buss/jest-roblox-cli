import { RateLimitError } from "@bedrock-rbx/ocale";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromPartial } from "@total-typescript/shoehorn";

import path from "node:path";
import type { TaskMeta, TestContext } from "vitest";
import { describe, it, vi } from "vitest";

import { recordQuotaLockout } from "#src/submit/quota-lockout.ts";
import { TaskQuotaError } from "#src/submit/task-quota-error.ts";
import { liveQuotaLockout, skipOnQuotaAsync, skipWhileQuotaLocked } from "./quota-skip.ts";

function fakeContext() {
	const meta: TaskMeta = {};
	const skip = vi.fn<(note?: string) => void>();
	return { context: fromPartial<TestContext>({ skip, task: { meta } }), meta, skip };
}

describe("quota-skip", () => {
	describe(liveQuotaLockout, () => {
		it("should keep one record folder for every live test on the machine", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({}, "/");

			expect(liveQuotaLockout(fileSystem, "/tmp")).toStrictEqual({
				directory: path.join("/tmp", "jest-roblox", "quota-e2e-live"),
				fileSystem,
			});
		});
	});

	describe(skipOnQuotaAsync, () => {
		it("should return the value of a call that succeeds", async ({ expect }) => {
			expect.assertions(1);

			const { context } = fakeContext();

			await expect(skipOnQuotaAsync(context, Promise.resolve("done"))).resolves.toBe("done");
		});

		it("should skip on a quota refusal from the runner", async ({ expect }) => {
			expect.assertions(3);

			const { context, meta, skip } = fakeContext();
			const refused = new TaskQuotaError({
				cause: new RateLimitError("Rate limited", {
					retryAfterSeconds: 1856,
					statusCode: 429,
				}),
				evidence: {
					code: "RESOURCE_EXHAUSTED",
					headers: {},
					kind: "create-quota",
					placeVersion: 42,
					retryAfterSeconds: 1856,
					timeoutSeconds: 300,
					unlockTime: "2026-10-04T13:20:10.627Z",
				},
				message: "RESOURCE_EXHAUSTED",
			});

			await expect(skipOnQuotaAsync(context, Promise.reject(refused))).rejects.toBe(refused);
			expect(skip).toHaveBeenCalledWith(
				"open-cloud-quota: Roblox refused the task create until 2026-10-04T13:20:10.627Z",
			);
			expect(meta.quotaRefusal).toBe(
				"Roblox refused the task create until 2026-10-04T13:20:10.627Z",
			);
		});

		it("should rethrow without skipping on any other failure", async ({ expect }) => {
			expect.assertions(2);

			const { context, skip } = fakeContext();
			const failure = new Error("Roblox task failed (SCRIPT_ERROR): boom");

			await expect(skipOnQuotaAsync(context, Promise.reject(failure))).rejects.toBe(failure);
			expect(skip).not.toHaveBeenCalled();
		});
	});

	describe(skipWhileQuotaLocked, () => {
		it("should skip as a remembered refusal while one of the key is in force", ({ expect }) => {
			expect.assertions(2);

			const { context, meta, skip } = fakeContext();
			const store = {
				directory: "/quota",
				fileSystem: createMemoryFileSystem({}, "/").fileSystem,
			};
			const unlock = new Date(Date.now() + 600_000);
			const unlockTime = unlock.toISOString();
			recordQuotaLockout(store, { apiKey: "live-key", unlockTime });

			skipWhileQuotaLocked(context, { apiKey: "live-key", store });

			expect(skip).toHaveBeenCalledWith(
				`open-cloud-quota: a refusal recorded earlier on this machine holds until ${unlockTime}`,
			);
			expect(meta.quotaRefusal).toBe(
				`a refusal recorded earlier on this machine holds until ${unlockTime}`,
			);
		});

		it("should run when no refusal is on record", ({ expect }) => {
			expect.assertions(1);

			const { context, skip } = fakeContext();
			const store = {
				directory: "/quota",
				fileSystem: createMemoryFileSystem({}, "/").fileSystem,
			};

			skipWhileQuotaLocked(context, { apiKey: "live-key", store });

			expect(skip).not.toHaveBeenCalled();
		});
	});
});
