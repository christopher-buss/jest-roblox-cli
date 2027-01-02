import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { createTaggedStyles } from "#test/helpers/unit/format/tagged-styles.ts";
import type { JestResult, TestFileResult } from "../types/jest-result-types.ts";
import type { TimingResult } from "../types/timing-types.ts";
import { formatDurationLine, hostDisplayMs } from "./render.ts";

function makeResult(hostTimes: Array<number | undefined>): JestResult {
	return fromAny({
		testResults: hostTimes.map((hostMs) => fromAny<TestFileResult, unknown>({ hostMs })),
	});
}

const TIMING = {
	executionMs: 500,
	setupMs: 20,
	startTime: 0,
	testsMs: 0,
	totalMs: 700,
} satisfies TimingResult;

describe("render", () => {
	describe(hostDisplayMs, () => {
		it("should round host time to whole milliseconds and pass no host time through", ({
			expect,
		}) => {
			expect.assertions(1);

			expect([hostDisplayMs({ hostMs: 7.6 }), hostDisplayMs({})]).toStrictEqual([
				8,
				undefined,
			]);
		});
	});

	describe(formatDurationLine, () => {
		const styles = createTaggedStyles();

		it("should split the execution window into startup and files by host time", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				formatDurationLine({
					result: makeResult([100.4, 200.3, undefined]),
					styles,
					timing: { ...TIMING, coverageMs: 30, stagingMs: 10, uploadMs: 40 },
				}),
			).toBe(
				"<dim>   Duration</dim>  700ms <dim>(upload 40ms, startup 179ms, setup 20ms, files 301ms, cli 120ms, staging 10ms, coverage 30ms)</dim>",
			);
		});

		it("should clamp startup at zero and omit a zero setup", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatDurationLine({
					result: makeResult([900]),
					styles,
					timing: { ...TIMING, setupMs: undefined },
				}),
			).toBe(
				"<dim>   Duration</dim>  700ms <dim>(startup 0ms, files 900ms, cli 200ms)</dim>",
			);
		});

		it("should estimate busy time from the longest file in the parallel breakdown", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				formatDurationLine({
					result: makeResult([100, 350, 150]),
					styles,
					timing: {
						...TIMING,
						items: [
							{ filesMs: 100, testsMs: 0 },
							{ filesMs: 349.6, setupMs: 19.6, testsMs: 0 },
							{ filesMs: 150, testsMs: 0 },
						],
						slots: 2,
					},
				}),
			).toBe(
				"<dim>   Duration</dim>  700ms <dim>(startup 131ms, setup 12ms, files 357ms, cli 200ms)</dim>",
			);
		});

		it("should split by host time only when files carry it", ({ expect }) => {
			expect.assertions(1);

			expect([
				formatDurationLine({ result: makeResult([300]), styles, timing: TIMING }),
				formatDurationLine({ result: makeResult([undefined]), styles, timing: TIMING }),
				formatDurationLine({ result: makeResult([]), styles, timing: TIMING }),
			]).toStrictEqual([
				"<dim>   Duration</dim>  700ms <dim>(startup 180ms, setup 20ms, files 300ms, cli 200ms)</dim>",
				"<dim>   Duration</dim>  700ms <dim>(environment 480ms, setup 20ms, tests 0ms, cli 200ms)</dim>",
				"<dim>   Duration</dim>  700ms <dim>(environment 480ms, setup 20ms, tests 0ms, cli 200ms)</dim>",
			]);
		});
	});
});
