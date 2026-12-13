import type process from "node:process";
import { describe, it, vi } from "vitest";

import { bindProcessProbe } from "./process-probe.ts";

describe(bindProcessProbe, () => {
	it("should probe the specified process without delivering a signal", ({ expect }) => {
		expect.assertions(2);

		const kill = vi.fn<typeof process.kill>(() => true);

		expect(bindProcessProbe(kill)(123)).toBe(true);
		expect(kill).toHaveBeenCalledExactlyOnceWith(123, 0);
	});

	it("should return false when the signal probe fails", ({ expect }) => {
		expect.assertions(1);

		const probe = bindProcessProbe(() => {
			throw new Error("No such process");
		});

		expect(probe(123)).toBe(false);
	});
});
