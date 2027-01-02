import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import type { JestResult, TestFileResult } from "../types/jest-result-types.ts";
import type { TimingResult } from "../types/timing-types.ts";
import { measureRunPhases, measureTimingBreakdown } from "./duration-breakdown.ts";

const TIMING = {
	coverageMs: 30,
	executionMs: 500,
	setupMs: 20,
	stagingMs: 10,
	startTime: 0,
	testsMs: 300,
	totalMs: 700,
	uploadMs: 40,
} satisfies TimingResult;

const TESTS_WINDOW = [undefined];
const FILES_WINDOW = [75];

function makeResult(hostTimes: Array<number | undefined>): JestResult {
	return fromAny({
		testResults: hostTimes.map((hostMs) => fromAny<TestFileResult, unknown>({ hostMs })),
	});
}

function renderDurationParts(
	timing: TimingResult,
	hostTimes: Array<number | undefined>,
): Array<string> {
	return measureRunPhases(timing, makeResult(hostTimes)).map(
		({ label, ms }) => `${label} ${ms}ms`,
	);
}

describe("duration-breakdown", () => {
	describe(measureRunPhases, () => {
		it("should account for queued work and share a capped execution window proportionally", ({
			expect,
		}) => {
			expect.assertions(1);

			const timing = {
				...TIMING,
				items: [
					{ setupMs: 500, testsMs: 100 },
					{ setupMs: 0, testsMs: 400 },
					{ setupMs: 0, testsMs: 600 },
				],
				slots: 2,
			};

			expect(renderDurationParts(timing, TESTS_WINDOW)).toStrictEqual([
				"upload 40ms",
				"environment 0ms",
				"setup 156ms",
				"tests 344ms",
				"cli 120ms",
				"staging 10ms",
				"coverage 30ms",
			]);
		});

		it.for([
			{ expected: ["environment 350ms", "setup 38ms", "tests 112ms"], slots: 2 },
			{ expected: ["environment 400ms", "setup 25ms", "tests 75ms"], slots: 3 },
			{ expected: ["environment 400ms", "setup 25ms", "tests 75ms"], slots: 8 },
		])(
			"should account for three items across $slots slots",
			({ expected, slots }, { expect }) => {
				expect.assertions(1);

				const parts = renderDurationParts(
					{
						...TIMING,
						items: [{ setupMs: 75, testsMs: 25 }, { testsMs: 100 }, { testsMs: 100 }],
						slots,
					},
					TESTS_WINDOW,
				);

				expect(parts.slice(1, 4)).toStrictEqual(expected);
			},
		);

		it("should reconcile uneven fractional phases to whole milliseconds", ({ expect }) => {
			expect.assertions(1);
			expect(
				renderDurationParts(
					{
						...TIMING,
						coverageMs: 29.75,
						executionMs: 500.25,
						items: [
							{ setupMs: 22.4, testsMs: 55.25 },
							{ setupMs: 5.1, testsMs: 15 },
						],
						slots: 2,
						stagingMs: 10.3,
						uploadMs: 40.1,
					},
					TESTS_WINDOW,
				),
			).toStrictEqual([
				"upload 40ms",
				"environment 422ms",
				"setup 22ms",
				"tests 56ms",
				"cli 120ms",
				"staging 10ms",
				"coverage 30ms",
			]);
		});

		it("should print zero work when the items have no measured time", ({ expect }) => {
			expect.assertions(1);
			expect(
				renderDurationParts(
					{ ...TIMING, items: [{ testsMs: 0 }, { testsMs: 0 }], slots: 2 },
					TESTS_WINDOW,
				).slice(1, 3),
			).toStrictEqual(["environment 500ms", "tests 0ms"]);
		});

		it("should count setup for parallel files without a host measurement", ({ expect }) => {
			expect.assertions(1);

			const parts = renderDurationParts(
				{
					...TIMING,
					items: [
						{ filesMs: 75, setupMs: 25, testsMs: 1 },
						{ setupMs: 10, testsMs: 900 },
					],
					slots: 2,
				},
				FILES_WINDOW,
			);

			expect(parts.slice(1, 4)).toStrictEqual(["startup 400ms", "setup 32ms", "files 68ms"]);
		});

		it.for([
			{
				executionMs: 500,
				expected: ["startup 147ms", "setup 28ms", "files 325ms", "cli 200ms"],
				scenario: "room for the measured span and setup",
				thirdItemIntervals: [{ endMs: 350, startMs: 250 }],
				window: FILES_WINDOW,
			},
			{
				executionMs: 330,
				expected: ["startup 0ms", "setup 5ms", "files 325ms", "cli 370ms"],
				scenario: "limited room for setup",
				thirdItemIntervals: [{ endMs: 350, startMs: 250 }],
				window: FILES_WINDOW,
			},
			{
				executionMs: 300,
				expected: ["startup 0ms", "files 300ms", "cli 400ms"],
				scenario: "file work longer than execution",
				thirdItemIntervals: [{ endMs: 350, startMs: 250 }],
				window: FILES_WINDOW,
			},
			{
				executionMs: 500,
				expected: ["startup 297ms", "setup 28ms", "files 175ms", "cli 200ms"],
				scenario: "missing intervals",
				thirdItemIntervals: undefined,
				window: FILES_WINDOW,
			},
			{
				executionMs: 500,
				expected: ["environment 471ms", "setup 28ms", "tests 1ms", "cli 200ms"],
				scenario: "test work",
				thirdItemIntervals: [{ endMs: 350, startMs: 250 }],
				window: TESTS_WINDOW,
			},
		])(
			"should reconcile parallel file intervals with $scenario",
			({ executionMs, expected, thirdItemIntervals, window }, { expect }) => {
				expect.assertions(1);

				const parts = renderDurationParts(
					{
						executionMs,
						items: [
							{
								fileIntervals: [{ endMs: 225, startMs: 75 }],
								filesMs: 150,
								setupMs: 15,
								testsMs: 1,
							},
							{
								fileIntervals: [{ endMs: 100, startMs: 0 }],
								filesMs: 100,
								setupMs: 15,
								testsMs: 1,
							},
							{
								fileIntervals: thirdItemIntervals,
								filesMs: 100,
								setupMs: 25,
								testsMs: 1,
							},
						],
						slots: 2,
						startTime: 0,
						testsMs: 3,
						totalMs: 700,
					},
					window,
				);

				expect(parts).toStrictEqual(expected);
			},
		);

		it.for([
			{ itemCount: 2, slots: 1 },
			{ itemCount: 1, slots: 2 },
		])(
			"should preserve serial file timing for $itemCount items and $slots slots",
			({ itemCount, slots }, { expect }) => {
				expect.assertions(1);

				const item = {
					fileIntervals: [{ endMs: 90, startMs: 40 }],
					filesMs: 50,
					setupMs: 40,
					testsMs: 10,
				};
				const parts = renderDurationParts(
					{
						...TIMING,
						items: [item, item].slice(0, itemCount),
						slots,
					},
					FILES_WINDOW,
				);

				expect(parts.slice(1, 4)).toStrictEqual([
					"startup 405ms",
					"setup 20ms",
					"files 75ms",
				]);
			},
		);

		it.for([
			{ items: [{ setupMs: 40, testsMs: 200 }], slots: 3 },
			{ items: [{ setupMs: 40, testsMs: 200 }, { testsMs: 400 }], slots: 1 },
			{ items: [], slots: 3 },
		])("should preserve serial formatting", ({ items, slots }, { expect }) => {
			expect.assertions(1);

			expect(
				renderDurationParts({ ...TIMING, items, slots, testsMs: 100 }, TESTS_WINDOW),
			).toStrictEqual([
				"upload 40ms",
				"environment 380ms",
				"setup 20ms",
				"tests 100ms",
				"cli 120ms",
				"staging 10ms",
				"coverage 30ms",
			]);
		});
	});

	describe(measureTimingBreakdown, () => {
		it("should report the environment and tests phases in console order without host time", ({
			expect,
		}) => {
			expect.assertions(2);

			const breakdown = measureTimingBreakdown(TIMING, makeResult([undefined]));

			expect(breakdown).toStrictEqual({
				cliMs: 120,
				coverageMs: 30,
				environmentMs: 180,
				setupMs: 20,
				stagingMs: 10,
				startTime: 0,
				testsMs: 300,
				totalMs: 700,
				uploadMs: 40,
			});
			expect(Object.keys(breakdown)).toStrictEqual([
				"startTime",
				"totalMs",
				"uploadMs",
				"environmentMs",
				"setupMs",
				"testsMs",
				"cliMs",
				"stagingMs",
				"coverageMs",
			]);
		});

		it("should report the startup and files phases when files carry host time", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				measureTimingBreakdown(TIMING, makeResult([100.4, 200.3, undefined])),
			).toStrictEqual({
				cliMs: 120,
				coverageMs: 30,
				filesMs: 301,
				setupMs: 20,
				stagingMs: 10,
				startTime: 0,
				startupMs: 179,
				totalMs: 700,
				uploadMs: 40,
			});
		});

		it("should omit the phases the console line omits", ({ expect }) => {
			expect.assertions(1);

			expect(
				measureTimingBreakdown(
					{ executionMs: 500, startTime: 9, testsMs: 450, totalMs: 600 },
					makeResult([]),
				),
			).toStrictEqual({
				cliMs: 100,
				environmentMs: 50,
				startTime: 9,
				testsMs: 450,
				totalMs: 600,
			});
		});
	});
});
