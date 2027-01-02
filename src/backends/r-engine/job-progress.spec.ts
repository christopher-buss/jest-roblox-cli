import { describe, it } from "vitest";

import { GAME_OUTPUT_FLUSH_PREFIX } from "../../protocol/game-output.ts";
import { readJobProgress } from "./job-progress.ts";

const PREFIX = "@@jest-roblox-test-progress@@nonce:";

function mark(...fields: ReadonlyArray<unknown>) {
	return {
		kind: "print",
		message: `${PREFIX}${JSON.stringify(fields)}`,
	};
}

describe(readJobProgress, () => {
	it("should omit file intervals when no file ran", ({ expect }) => {
		expect.assertions(1);

		expect(readJobProgress(PREFIX, []).fileIntervals).toBeUndefined();
	});

	it("should measure file and test windows on the host clock", ({ expect }) => {
		expect.assertions(2);

		const progress = readJobProgress(PREFIX, [
			mark("file-start", "file.spec", 12),
			mark("test-start", "same name", 1, 12.125),
			mark("test-end", 1, 12.375),
			mark("test-start", "same name", 2, 12.5),
			mark("test-end", 2, 12.5),
			mark("file-end", 13),
		]);

		expect(progress.fileIntervals).toStrictEqual([{ endMs: 13000, startMs: 12000 }]);
		expect(progress.hostTime).toStrictEqual({
			attributed: [
				{ file: "file.spec", gaps: {}, hostMs: 250, position: 1, test: "same name" },
				{ file: "file.spec", gaps: {}, hostMs: 0, position: 2, test: "same name" },
				{ file: "file.spec", gaps: {}, hostMs: 1000 },
			],
		});
	});

	it("should merge the gaps and host time of each attempt of a retried test", ({ expect }) => {
		expect.assertions(2);

		const progress = readJobProgress(PREFIX, [
			mark("file-start", "file.spec", 12),
			mark("test-start", "flaky", 1, 12.125),
			{ kind: "missing", message: "First.Gap is not emulated" },
			mark("test-end", 1, 12.25),
			mark("test-start", "other", 2, 12.25),
			mark("test-end", 2, 12.5),
			mark("test-start", "flaky", 1, 12.5),
			{ kind: "missing", message: "Second.Gap is not emulated" },
			mark("test-end", 1, 13),
			mark("file-end", 14),
		]);

		expect(progress.gaps).toStrictEqual({
			attributed: [
				{ file: "file.spec", gaps: {} },
				{
					file: "file.spec",
					gaps: { "First.Gap": 1, "Second.Gap": 1 },
					position: 1,
					test: "flaky",
				},
				{ file: "file.spec", gaps: {}, position: 2, test: "other" },
			],
			unattributed: {},
		});
		expect(progress.hostTime).toStrictEqual({
			attributed: [
				{
					file: "file.spec",
					gaps: { "First.Gap": 1, "Second.Gap": 1 },
					hostMs: 625,
					position: 1,
					test: "flaky",
				},
				{ file: "file.spec", gaps: {}, hostMs: 250, position: 2, test: "other" },
				{ file: "file.spec", gaps: {}, hostMs: 2000 },
			],
		});
	});

	it("should give the first test of each file its own entry", ({ expect }) => {
		expect.assertions(1);

		const progress = readJobProgress(PREFIX, [
			mark("file-start", "first.spec"),
			mark("test-start", "first test", 1),
			mark("test-end", 1),
			mark("file-end"),
			mark("file-start", "second.spec"),
			mark("test-start", "second test", 1),
			{ kind: "missing", message: "Second.Gap is not emulated" },
			mark("test-end", 1),
			mark("file-end"),
		]);

		expect(progress.gaps).toStrictEqual({
			attributed: [
				{ file: "first.spec", gaps: {} },
				{ file: "first.spec", gaps: {}, position: 1, test: "first test" },
				{ file: "second.spec", gaps: {} },
				{
					file: "second.spec",
					gaps: { "Second.Gap": 1 },
					position: 1,
					test: "second test",
				},
			],
			unattributed: {},
		});
	});

	it.for([
		[mark("file-start", "second.spec", 3)],
		[mark("file-start", "second.spec", 3), mark("file-end")],
		[mark("file-start", "second.spec"), mark("file-end", 4)],
	])("should withhold intervals when a file window cannot be measured", (output, { expect }) => {
		expect.assertions(1);

		const progress = readJobProgress(PREFIX, [
			mark("file-start", "first.spec", 1),
			mark("file-end", 2),
			...output,
		]);

		expect(progress.fileIntervals).toBeUndefined();
	});

	it("should report a lower bound from the last test start in an unfinished file", ({
		expect,
	}) => {
		expect.assertions(2);

		const progress = readJobProgress(PREFIX, [
			mark("file-start", "file.spec", 12),
			mark("test-start", "stalled", 1, 12.25),
		]);

		expect(progress.hostTime).toBeUndefined();
		expect(progress.unfinishedFileHostTime).toStrictEqual({
			file: "file.spec",
			gaps: {},
			hostMs: 250,
		});
	});

	it("should report a zero lower bound when a file times out during load", ({ expect }) => {
		expect.assertions(1);

		const progress = readJobProgress(PREFIX, [mark("file-start", "file.spec", 12)]);

		expect(progress.unfinishedFileHostTime).toStrictEqual({
			file: "file.spec",
			gaps: {},
			hostMs: 0,
		});
	});

	it("should include time through the last test end when a file times out", ({ expect }) => {
		expect.assertions(1);

		const progress = readJobProgress(PREFIX, [
			mark("file-start", "file.spec", 12),
			mark("test-start", "finished", 1, 12.25),
			mark("test-end", 1, 12.5),
		]);

		expect(progress.unfinishedFileHostTime).toStrictEqual({
			file: "file.spec",
			gaps: {},
			hostMs: 500,
		});
	});

	it("should discard host times when a later clock read fails and retain gaps", ({ expect }) => {
		expect.assertions(2);

		const progress = readJobProgress(PREFIX, [
			mark("file-start", "file.spec", 12),
			mark("file-end", 13),
			mark("file-start", "another.spec"),
			{ kind: "missing", message: "Stats.GetTotalMemoryUsageMb is not emulated" },
			mark("file-end"),
		]);

		expect(progress.hostTime).toBeUndefined();
		expect(progress.gaps!.attributed[1]!.gaps).toStrictEqual({
			"Stats.GetTotalMemoryUsageMb": 1,
		});
	});

	it.for([
		{ field: "numTodoTests", value: "three" },
		{ field: "snapshotWrites", value: { "file.snap": 3 } },
	])("should reject a file result with invalid $field", ({ field, value }, { expect }) => {
		expect.assertions(1);

		const file = {
			[field]: value,
			numFailingTests: 0,
			numPassingTests: 0,
			numPendingTests: 0,
			testFilePath: "file.spec",
			testResults: [],
		};

		expect(() => readJobProgress(PREFIX, [mark("file-result", file)])).toThrow(field);
	});

	it("should read the test result from a finished file", ({ expect }) => {
		expect.assertions(1);

		const file = {
			numFailingTests: 0,
			numPassingTests: 0,
			numPendingTests: 1,
			testFilePath: "folder/file.spec",
			testResults: [],
		};

		expect(readJobProgress(PREFIX, [mark("file-result", file)]).files).toStrictEqual([file]);
	});

	it("should retain the last open test and distinguish duplicate test names by position", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(
			readJobProgress(PREFIX, [
				mark("file-start", "folder/file.spec"),
				mark("test-start", "same name", 1),
				{ kind: "info", message: "unrelated" },
				mark("test-end", 1),
				mark("test-start", "same name", 2),
				{ kind: "missing", message: "Stats.GetTotalMemoryUsageMb is not emulated" },
			]),
		).toStrictEqual({
			files: [],
			fileWindows: [{ file: "folder/file.spec", started: 0 }],
			gaps: {
				attributed: [
					{ file: "folder/file.spec", gaps: {} },
					{ file: "folder/file.spec", gaps: {}, position: 1, test: "same name" },
					{
						file: "folder/file.spec",
						gaps: { "Stats.GetTotalMemoryUsageMb": 1 },
						position: 2,
						test: "same name",
					},
				],
				unattributed: {},
			},
			windows: [
				{ ended: 3, file: "folder/file.spec", position: 1, started: 1, test: "same name" },
				{ file: "folder/file.spec", position: 2, started: 4, test: "same name" },
			],
		});
	});

	it("should keep setup gaps separate and assign deferred gaps to the last file", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(
			readJobProgress(PREFIX, [
				{ kind: "missing", message: "Setup.Gap is not emulated" },
				mark("file-start", "first"),
				{ kind: "missing", message: "First.Gap is not emulated" },
				mark("file-end"),
				{ kind: "missing", message: "Deferred.Gap is not emulated" },
				mark("file-start", "second"),
				mark("file-end"),
			]),
		).toStrictEqual({
			files: [],
			fileWindows: [
				{ ended: 3, file: "first", started: 1 },
				{ ended: 6, file: "second", started: 5 },
			],
			gaps: {
				attributed: [
					{ file: "first", gaps: { "Deferred.Gap": 1, "First.Gap": 1 } },
					{ file: "second", gaps: {} },
				],
				unattributed: { "Setup.Gap": 1 },
			},
			windows: [],
		});
	});

	it("should retain a file interrupted before the first test and ignore other prefixes", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(
			readJobProgress(PREFIX, [
				{ kind: "print", message: "@@jest-roblox-test-progress@@ordinary output" },
				mark("file-start", "loading.spec"),
				{ kind: "print", message: `${GAME_OUTPUT_FLUSH_PREFIX}unique` },
			]),
		).toStrictEqual({
			files: [],
			fileWindows: [{ file: "loading.spec", started: 1 }],
			gaps: undefined,
			windows: [],
		});
	});

	it("should reject malformed markers and unmatched boundaries", ({ expect }) => {
		expect.assertions(8);

		const syntaxError: unknown = expect.any(SyntaxError);

		expect(() => readJobProgress(PREFIX, [{ kind: "print", message: `${PREFIX}{` }])).toThrow(
			expect.objectContaining({
				cause: syntaxError,
				message: "r-engine printed invalid test progress",
			}),
		);
		expect(() => readJobProgress(PREFIX, [mark("bogus")])).toThrow("invalid test progress");
		expect(() => readJobProgress(PREFIX, [mark("test-start", "test", 1)])).toThrow(
			"outside its file",
		);
		expect(() => {
			return readJobProgress(PREFIX, [
				mark("file-start", "first"),
				mark("file-start", "second"),
			]);
		}).toThrow("before the previous file ended");
		expect(() => {
			return readJobProgress(PREFIX, [
				mark("file-start", "file.spec"),
				mark("test-start", "first", 1),
				mark("test-start", "second", 2),
			]);
		}).toThrow("before the previous test ended");
		expect(() => readJobProgress(PREFIX, [mark("file-end")])).toThrow("was not running");
		expect(() => readJobProgress(PREFIX, [mark("test-end", 1)])).toThrow("was not running");
		expect(() => readJobProgress(PREFIX, [{ kind: "missing", message: "unknown" }])).toThrow(
			"invalid missing line",
		);
	});

	it("should ignore progress text on non-print output", ({ expect }) => {
		expect.assertions(1);

		const marker = mark("file-start", "file.spec");

		expect(
			readJobProgress(PREFIX, [{ ...marker, kind: "error" }, marker]).fileWindows,
		).toStrictEqual([{ file: "file.spec", started: 1 }]);
	});

	it.for([
		" is not emulated",
		"unexpected\nClass.Member is not emulated",
		"unexpected\rClass.Member is not emulated",
		"unexpected\u2028Class.Member is not emulated",
		"unexpected\u2029Class.Member is not emulated",
		"Class.Member is not emulated yet",
	])("should reject a malformed missing message (%j)", (message, { expect }) => {
		expect.assertions(1);

		expect(() => readJobProgress(PREFIX, [{ kind: "missing", message }])).toThrow(
			"invalid missing line",
		);
	});
});
