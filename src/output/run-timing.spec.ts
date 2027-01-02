import { describe, it } from "vitest";

import { addPreDispatchTiming } from "./run-timing.ts";

describe(addPreDispatchTiming, () => {
	it("should fold coverage and staging into the run total", ({ expect }) => {
		expect.assertions(1);

		expect(
			addPreDispatchTiming(
				{ executionMs: 100, startTime: 5, testsMs: 40, totalMs: 200 },
				{ coverageMs: 30, stagingMs: 20 },
			),
		).toStrictEqual({
			coverageMs: 30,
			executionMs: 100,
			stagingMs: 20,
			startTime: 5,
			testsMs: 40,
			totalMs: 250,
		});
	});
});
