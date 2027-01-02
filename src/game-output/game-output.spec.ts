import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import type { GameOutputEntry } from "../protocol/game-output.ts";
import {
	buildBatchGameOutput,
	buildGroupedGameOutput,
	countGroupedEntries,
	formatGameOutputNotice,
	parseGameOutput,
	writeGameOutput,
	writeGroupedGameOutput,
} from "./game-output.ts";

describe("game-output", () => {
	describe(parseGameOutput, () => {
		it("should parse valid JSON array of log entries", ({ expect }) => {
			expect.assertions(2);

			const entries: Array<GameOutputEntry> = [
				{ message: "Hello", messageType: 0, timestamp: 1000 },
				{ message: "Warning!", messageType: 1, timestamp: 1001 },
			];

			const result = parseGameOutput(JSON.stringify(entries));

			expect(result).toHaveLength(2);
			expect(result[0]!.message).toBe("Hello");
		});

		it("should return empty array for undefined input", ({ expect }) => {
			expect.assertions(1);

			const result = parseGameOutput(undefined);

			expect(result).toBeEmpty();
		});

		it("should throw on output that is not JSON", ({ expect }) => {
			expect.assertions(1);

			expect(() => parseGameOutput("[][]")).toThrow(SyntaxError);
		});

		it("should return empty array for empty array JSON", ({ expect }) => {
			expect.assertions(1);

			const result = parseGameOutput("[]");

			expect(result).toBeEmpty();
		});

		it("should return empty array when JSON is parseable but does not match schema", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = parseGameOutput(JSON.stringify([{ wrong: "shape" }]));

			expect(result).toBeEmpty();
		});
	});

	describe(writeGameOutput, () => {
		it("should write entries to file as JSON", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const testFile = path.resolve("game-output.json");
			const entries: Array<GameOutputEntry> = [
				{ message: "test", messageType: 0, timestamp: 1000 },
			];

			writeGameOutput({ entries, filePath: testFile, fileSystem });

			const written = JSON.parse(fileSystem.readFileSync(testFile, "utf-8"));

			expect(written).toStrictEqual(entries);
		});

		it("should write to existing directory without creating it", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const testFile = path.resolve("game-output.json");
			writeGameOutput({ entries: [], filePath: testFile, fileSystem });
			const entries: Array<GameOutputEntry> = [
				{ message: "second", messageType: 0, timestamp: 2000 },
			];

			writeGameOutput({ entries, filePath: testFile, fileSystem });

			const written = JSON.parse(fileSystem.readFileSync(testFile, "utf-8"));

			expect(written).toStrictEqual(entries);
		});

		it("should create parent directories", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const nested = path.resolve("nested", "game-output.json");
			writeGameOutput({ entries: [], filePath: nested, fileSystem });

			expect(fileSystem.existsSync(nested)).toBeTrue();
		});
	});

	describe(buildGroupedGameOutput, () => {
		it("should build one group per source in order, parsing each raw payload", ({ expect }) => {
			expect.assertions(1);

			const raw = JSON.stringify([{ message: "hi", messageType: 0, timestamp: 1 }]);
			const groups = buildGroupedGameOutput([
				{ package: "@scope/a", project: "client", raw },
				{ package: "@scope/b", project: "server", raw: undefined },
			]);

			expect(groups).toStrictEqual([
				{
					entries: [{ message: "hi", messageType: 0, timestamp: 1 }],
					package: "@scope/a",
					project: "client",
				},
				{ entries: [], package: "@scope/b", project: "server" },
			]);
		});

		it("should omit the package field when the source has none (multi mode)", ({ expect }) => {
			expect.assertions(1);

			const groups = buildGroupedGameOutput([{ project: "client", raw: undefined }]);

			expect(groups).toStrictEqual([{ entries: [], project: "client" }]);
		});
	});

	describe(buildBatchGameOutput, () => {
		it("should build one batch-scoped group holding the whole run's output", ({ expect }) => {
			expect.assertions(1);

			const raw = JSON.stringify([{ message: "hi", messageType: 0, timestamp: 1 }]);

			const groups = buildBatchGameOutput(raw);

			expect(groups).toStrictEqual([
				{
					entries: [{ message: "hi", messageType: 0, timestamp: 1 }],
					project: "(all projects)",
					scope: "batch",
				},
			]);
		});

		it("should still name the scope when the run captured nothing", ({ expect }) => {
			expect.assertions(1);

			const groups = buildBatchGameOutput(undefined);

			expect(groups).toStrictEqual([
				{ entries: [], project: "(all projects)", scope: "batch" },
			]);
		});
	});

	describe(countGroupedEntries, () => {
		it("should sum entry counts across groups", ({ expect }) => {
			expect.assertions(1);

			const count = countGroupedEntries([
				{ entries: [{ message: "a", messageType: 0, timestamp: 1 }], project: "x" },
				{ entries: [], project: "y" },
				{
					entries: [
						{ message: "b", messageType: 0, timestamp: 2 },
						{ message: "c", messageType: 0, timestamp: 3 },
					],
					project: "z",
				},
			]);

			expect(count).toBe(3);
		});
	});

	describe(writeGroupedGameOutput, () => {
		it("should write grouped entries to file as JSON, creating parent dirs", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const testFile = path.resolve("game-output.log");
			const groups = [
				{
					entries: [{ message: "test", messageType: 0, timestamp: 1000 }],
					package: "@scope/a",
					project: "client",
				},
			];

			writeGroupedGameOutput({ filePath: testFile, fileSystem, groups });

			const written = JSON.parse(fileSystem.readFileSync(testFile, "utf-8"));

			expect(written).toStrictEqual(groups);
		});
	});

	describe(formatGameOutputNotice, () => {
		it("should return notice with file path and entry count", ({ expect }) => {
			expect.assertions(2);

			const notice = formatGameOutputNotice("/tmp/output.json", 5);

			expect(notice).toContain("/tmp/output.json");
			expect(notice).toContain("5");
		});

		it("should return empty string for zero entries", ({ expect }) => {
			expect.assertions(1);

			const notice = formatGameOutputNotice("/tmp/output.json", 0);

			expect(notice).toBe("");
		});
	});
});
