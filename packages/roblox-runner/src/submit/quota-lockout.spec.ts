import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import path from "node:path";
import { describe, it, type TestContext, vi } from "vitest";

import { readQuotaLockout, recordQuotaLockout } from "./quota-lockout.ts";

const DIRECTORY = "/state/jest-roblox";
const API_KEY = "secret-api-key";

function createStore({ onTestFinished }: Pick<TestContext, "onTestFinished">) {
	vi.useFakeTimers({ now: new Date("2026-09-22T12:00:00Z") });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { fileSystem, volume } = createMemoryFileSystem({}, "/");
	return { store: { directory: DIRECTORY, fileSystem }, volume };
}

describe("quota-lockout", () => {
	describe(readQuotaLockout, () => {
		it("should report a recorded refusal with the seconds left until it ends", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { store } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.500Z" });
			const lockout = readQuotaLockout(store, API_KEY);

			expect(lockout!.unlockTime).toBe("2026-09-22T12:30:00.500Z");
			expect(lockout!.retryAfterSeconds).toBe(1801);
		});

		it("should ignore a refusal that has ended", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const { store } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T11:59:59.000Z" });

			expect(readQuotaLockout(store, API_KEY)).toBeUndefined();
		});

		it("should keep a refusal to the API key that received it", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { store } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.000Z" });

			expect(readQuotaLockout(store, "another-key")).toBeUndefined();
		});

		it("should ignore a record whose unlock time is not a date", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { store } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "soon" });

			expect(readQuotaLockout(store, API_KEY)).toBeUndefined();
		});

		it("should treat a refusal as ended at its unlock instant", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { store } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:00:00.000Z" });

			expect(readQuotaLockout(store, API_KEY)).toBeUndefined();
		});

		it.for([
			"{not json",
			"null",
			"[]",
			'{"unlockTime":5}',
			'{"unlockTime":["2026-09-22T12:30:00.000Z"]}',
		])("should ignore a record that reads %s", (content, { expect, onTestFinished }) => {
			expect.assertions(1);

			const { store, volume } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.000Z" });
			for (const file of Object.keys(volume.toJSON())) {
				volume.writeFileSync(file, content);
			}

			expect(readQuotaLockout(store, API_KEY)).toBeUndefined();
		});
	});

	describe(recordQuotaLockout, () => {
		it("should name the record by a hash and never write the API key", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { store, volume } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.000Z" });
			const files = volume.toJSON();

			expect(Object.keys(files)).toSatisfyAll((file) => !file.includes(API_KEY));
			expect(Object.values(files)).toSatisfyAll(
				(content: unknown) => !String(content).includes(API_KEY),
			);
		});

		it("should name the record by 32 hex characters of the hash", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { store } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.000Z" });

			expect(path.basename(readQuotaLockout(store, API_KEY)!.recordPath)).toMatch(
				/^[\da-f]{32}\.json$/,
			);
		});

		it("should not write again when the same unlock time is on record", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { store } = createStore({ onTestFinished });
			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.000Z" });
			const renameSync = vi.fn<(from: string, to: string) => void>();

			recordQuotaLockout(
				{ ...store, fileSystem: { ...store.fileSystem, renameSync } },
				{ apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.000Z" },
			);

			expect(renameSync).not.toHaveBeenCalled();
		});

		it("should keep the later unlock time when an earlier one arrives", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { store } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.000Z" });
			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:01:00.000Z" });

			expect(readQuotaLockout(store, API_KEY)!.unlockTime).toBe("2026-09-22T12:30:00.000Z");
		});

		it("should leave no temporary file behind", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const { store, volume } = createStore({ onTestFinished });

			recordQuotaLockout(store, { apiKey: API_KEY, unlockTime: "2026-09-22T12:30:00.000Z" });

			expect(Object.keys(volume.toJSON())).toSatisfyAll((file) => file.endsWith(".json"));
		});

		it("should drop its temporary file when the write fails", ({ expect, onTestFinished }) => {
			expect.assertions(2);

			const { store, volume } = createStore({ onTestFinished });
			const failing = {
				...store,
				fileSystem: {
					...store.fileSystem,
					renameSync: () => {
						throw new Error("disk full");
					},
				},
			};

			expect(() => {
				recordQuotaLockout(failing, {
					apiKey: API_KEY,
					unlockTime: "2026-09-22T12:30:00.000Z",
				});
			}).not.toThrow();
			expect(Object.keys(volume.toJSON())).toSatisfyAll((file) => !file.endsWith(".tmp"));
		});

		it("should not throw when the temporary file cannot be removed either", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { store } = createStore({ onTestFinished });
			const failing = {
				...store,
				fileSystem: {
					...store.fileSystem,
					renameSync: () => {
						throw new Error("disk full");
					},
					rmSync: () => {
						throw new Error("EPERM");
					},
				},
			};

			expect(() => {
				recordQuotaLockout(failing, {
					apiKey: API_KEY,
					unlockTime: "2026-09-22T12:30:00.000Z",
				});
			}).not.toThrow();
		});
	});
});
