import { getEventListeners } from "node:events";
import { describe, it, type TestContext, vi } from "vitest";

import { raceLimitsAsync, settlesWithinAsync } from "./deadline.ts";

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

const TIMEOUT = { error: () => new Error("too slow"), ms: 100 };

describe("deadline", () => {
	describe(raceLimitsAsync, () => {
		it("should settle as the work does before the timeout, and clear its timer", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			useFakeTimers(onTestFinished);

			await expect(raceLimitsAsync(Promise.resolve(1), { timeout: TIMEOUT })).resolves.toBe(
				1,
			);
			await expect(
				raceLimitsAsync(Promise.reject(new Error("broke")), { timeout: TIMEOUT }),
			).rejects.toThrow("broke");
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should reject with the timeout error when the work outlasts it", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useFakeTimers(onTestFinished);
			const racing = raceLimitsAsync(new Promise(() => {}), { timeout: TIMEOUT });
			const settled = racing.catch((err) => err);
			await vi.advanceTimersByTimeAsync(100);

			await expect(settled).resolves.toStrictEqual(new Error("too slow"));
		});

		it("should reject with the abort reason, at once when already aborted", async ({
			expect,
		}) => {
			expect.assertions(2);

			const run = new AbortController();
			const racing = raceLimitsAsync(new Promise(() => {}), { signal: run.signal });
			run.abort(new Error("interrupted"));

			await expect(racing).rejects.toThrow("interrupted");
			await expect(
				raceLimitsAsync(Promise.reject(new Error("later")), { signal: run.signal }),
			).rejects.toThrow("interrupted");
		});

		it("should stop listening to the signal once the work settles", async ({ expect }) => {
			expect.assertions(2);

			const run = new AbortController();

			await expect(raceLimitsAsync(Promise.resolve(1), { signal: run.signal })).resolves.toBe(
				1,
			);
			expect(getEventListeners(run.signal, "abort")).toStrictEqual([]);
		});
	});

	describe(settlesWithinAsync, () => {
		it("should report work that resolves or rejects in time as settled", async ({ expect }) => {
			expect.assertions(2);

			await expect(settlesWithinAsync(Promise.resolve(), 100)).resolves.toBeTrue();
			await expect(
				settlesWithinAsync(Promise.reject(new Error("broke")), 100),
			).resolves.toBeTrue();
		});

		it("should report work that outlasts the wait as unsettled", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useFakeTimers(onTestFinished);
			const settling = settlesWithinAsync(new Promise(() => {}), 100);
			await vi.advanceTimersByTimeAsync(100);

			await expect(settling).resolves.toBeFalse();
		});
	});
});
