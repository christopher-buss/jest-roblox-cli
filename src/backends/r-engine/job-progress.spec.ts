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
