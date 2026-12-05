import { describe, it, vi } from "vitest";

import { createUploadWaitObserver } from "./upload-wait.ts";

describe(createUploadWaitObserver, () => {
	it("should announce a wait without a duration and count each wait once", ({ expect }) => {
		expect.assertions(2);

		const announce = vi.fn<(message: string) => void>();
		const observe = createUploadWaitObserver(announce);
		observe({ phase: "started", reason: "operation-queue" });

		expect(announce.mock.calls).toStrictEqual([
			["Open Cloud operation queue, waiting (wait 1, 0s total)"],
		]);

		observe({ phase: "ended", reason: "operation-queue" });
		observe({ durationMs: 60_500, phase: "started", reason: "reported-budget" });
		observe({ durationMs: 60_500, phase: "ended", reason: "reported-budget" });

		expect(announce.mock.calls).toStrictEqual([
			["Open Cloud operation queue, waiting (wait 1, 0s total)"],
			["Open Cloud rate limit, waiting 1m 1s (wait 2, 1m 1s total)"],
		]);
	});
});
