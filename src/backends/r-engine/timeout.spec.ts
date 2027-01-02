import { describe, it } from "vitest";

import { timedOutJob } from "./timeout.ts";

const FINISHED = {
	numFailingTests: 1,
	numPassingTests: 2,
	numPendingTests: 3,
	perfStats: { runtime: 4 },
	testFilePath: "finished",
	testResults: [],
};

describe(timedOutJob, () => {
	it("should retain finished files and count their tests", ({ expect }) => {
		expect.assertions(3);

		const { entry, gaps, hostTime } = timedOutJob({
			entry: undefined,
			paths: ["finished", "stopped", "queued"],
			progress: {
				files: [
					{ ...FINISHED, snapshotWrites: { "finished.snap": "saved" } },
					{ ...FINISHED, numTodoTests: 1, testFilePath: "other" },
				],
				fileWindows: [
					{ ended: 1, file: "finished", started: 0 },
					{ file: "stopped", started: 2 },
				],
				gaps: {
					attributed: [
						{ file: "finished", gaps: { "A.B": 1 }, position: 1, test: "one" },
						{ file: "stopped", gaps: { "C.D": 1 }, position: 2, test: "two" },
					],
					unattributed: {},
				},
				hostTime: {
					attributed: [
						{ file: "finished", gaps: {}, hostMs: 11 },
						{ file: "stopped", gaps: {}, hostMs: 2, position: 2, test: "two" },
					],
				},
				windows: [{ ended: 4, file: "stopped", position: 2, started: 3, test: "two" }],
			},
		});

		expect(JSON.parse(entry.jestOutput)).toMatchObject({
			runner: { snapshotWrites: { "finished.snap": "saved" } },
			success: true,
			value: {
				numFailedTests: 2,
				numPassedTests: 4,
				numPendingTests: 6,
				numTodoTests: 1,
				numTotalTests: 13,
				startTime: 0,
				success: false,
				testResults: [
					FINISHED,
					{ testFilePath: "other" },
					{ failureMessage: "Timed out. Last seen: stopped after two", timedOut: true },
					{ failureMessage: "Timed out before queued started", timedOut: true },
				],
			},
		});
		expect(gaps!.attributed).toStrictEqual([
			{ file: "finished", gaps: { "A.B": 1 }, position: 1, test: "one" },
			{ file: "stopped", gaps: { "C.D": 1 } },
		]);
		expect(hostTime).toStrictEqual({
			attributed: [{ file: "finished", gaps: {}, hostMs: 11 }],
		});
	});

	it("should keep the final result and its runner fields if the job wrote it", ({ expect }) => {
		expect.assertions(2);

		const runner = { snapshotWrites: { "finished.snap": "snapshot" }, timing: { run: 15 } };
		const value = {
			numFailedTests: 1,
			numPassedTests: 2,
			numPendingTests: 3,
			numTotalTests: 6,
			startTime: 123,
			success: false,
			testResults: [FINISHED],
		};
		const { entry } = timedOutJob({
			entry: {
				gameOutput: "[]",
				jestOutput: JSON.stringify({ runner, success: true, value }),
			},
			paths: ["finished", "stuck"],
			progress: { files: [], fileWindows: [], gaps: undefined, windows: [] },
		});

		expect(entry.gameOutput).toBe("[]");
		expect(JSON.parse(entry.jestOutput)).toMatchObject({
			runner,
			value: { ...value, testResults: [FINISHED, { testFilePath: "stuck", timedOut: true }] },
		});
	});

	it("should keep file results when the final envelope reports a runner error", ({ expect }) => {
		expect.assertions(1);

		const { entry } = timedOutJob({
			entry: { jestOutput: JSON.stringify({ err: "run abandoned", success: false }) },
			paths: ["finished", "stuck"],
			progress: {
				files: [FINISHED],
				fileWindows: [{ file: "stuck", started: 0 }],
				gaps: undefined,
				windows: [{ file: "stuck", position: 1, started: 1, test: "hangs" }],
			},
		});

		expect(JSON.parse(entry.jestOutput)).toMatchObject({
			value: {
				testResults: [
					FINISHED,
					{ failureMessage: "Timed out. Last seen: stuck > hangs", timedOut: true },
				],
			},
		});
	});

	it("should keep the hook causes of a runner error", ({ expect }) => {
		expect.assertions(1);

		const hookCauses = ["could not find Jest's jest-circus module"];
		const { entry } = timedOutJob({
			entry: {
				jestOutput: JSON.stringify({
					err: "run abandoned",
					runner: { hookCauses },
					success: false,
				}),
			},
			paths: ["stuck"],
			progress: { files: [], fileWindows: [], gaps: undefined, windows: [] },
		});

		expect(JSON.parse(entry.jestOutput)).toMatchObject({ runner: { hookCauses } });
	});

	it("should name the running file when it stops in beforeAll", ({ expect }) => {
		expect.assertions(2);

		const { entry, hostTime } = timedOutJob({
			entry: undefined,
			paths: ["finished", "stuck"],
			progress: {
				files: [FINISHED],
				fileWindows: [
					{ ended: 3, file: "finished", started: 0 },
					{ file: "stuck", started: 4 },
				],
				gaps: undefined,
				windows: [{ ended: 2, file: "finished", position: 1, started: 1, test: "done" }],
			},
		});

		expect(JSON.parse(entry.jestOutput)).toMatchObject({
			value: {
				testResults: [
					FINISHED,
					{ failureMessage: "Timed out in file load or a hook: stuck", timedOut: true },
				],
			},
		});
		expect(hostTime).toBeUndefined();
	});

	it("should reject an invalid final result", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			timedOutJob({
				entry: { jestOutput: "{}" },
				paths: ["stuck"],
				progress: { files: [], fileWindows: [], gaps: undefined, windows: [] },
			});
		}).toThrow("Invalid Jest result");
	});
});
