import { describe, it } from "vitest";

import { MANIFEST_VERSION } from "#test/helpers/unit/coverage-versions.ts";
import type { CoverageManifest } from "../coverage-data/manifest/manifest.ts";
import { applyAttribution, harvestAttribution, mergeAttribution } from "./attribution.ts";

function exampleManifest(): CoverageManifest {
	return {
		buildId: "11111111-1111-1111-1111-111111111111",
		files: {
			"out/m.luau": {
				key: "out/m.luau",
				coverageMapPath: "out/m.luau.cov-map.json",
				instrumentedLuauPath: "out/m.luau",
				originalLuauPath: "out/m.luau",
				sourceHash: "abc",
				sourceMapPath: "out/m.luau.map",
				statementCount: 3,
			},
		},
		generatedAt: "2026-06-09T00:00:00.000Z",
		instrumenterVersion: 2,
		luauRoots: ["out"],
		nonInstrumentedFiles: {},
		shadowDir: ".jest-roblox/coverage",
		version: MANIFEST_VERSION,
	};
}

function warmManifest(): CoverageManifest {
	const manifest = exampleManifest();
	manifest.files["out/m.luau"] = {
		...manifest.files["out/m.luau"]!,
		coveringTestIds: { "1": ["stale"], "2": ["stale"] },
		staticStatementIds: ["0"],
	};

	return manifest;
}

describe("attribution", () => {
	describe(harvestAttribution, () => {
		it("should record a test's location and range hash when its source resolves to them", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = harvestAttribution({
				cumulative: {},
				entries: [
					{
						delta: { "out/m.luau": { s: [1] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => {
					return {
						location: { column: 0, line: 12 },
						testFileSourceHash: "hash-a",
						testSourceHash: "range-a",
					};
				},
			});

			expect(result.tests).toStrictEqual([
				{
					location: { column: 0, line: 12 },
					testCaseId: "adds",
					testFilePath: "out/m.spec.luau",
					testFileSourceHash: "hash-a",
					testId: "out/m.spec.luau::adds",
					testSourceHash: "range-a",
				},
			]);
		});

		it("should attribute a covered statement to the single test that hit it", ({ expect }) => {
			expect.assertions(2);

			const result = harvestAttribution({
				cumulative: {},
				entries: [
					{
						delta: { "out/m.luau": { s: [1] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.tests).toStrictEqual([
				{
					testCaseId: "adds",
					testFilePath: "out/m.spec.luau",
					testFileSourceHash: "hash-a",
					testId: "out/m.spec.luau::adds",
				},
			]);
			expect(result.coveringTestIds).toStrictEqual({
				"out/m.luau": { "1": ["out/m.spec.luau::adds"] },
			});
		});

		it("should attribute every statement a multi-statement test covered", ({ expect }) => {
			expect.assertions(1);

			const result = harvestAttribution({
				cumulative: {},
				entries: [
					{
						delta: { "out/m.luau": { s: [1, 3] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.coveringTestIds).toStrictEqual({
				"out/m.luau": {
					"1": ["out/m.spec.luau::adds"],
					"3": ["out/m.spec.luau::adds"],
				},
			});
		});

		it("should list both tests that overlap on one statement", ({ expect }) => {
			expect.assertions(2);

			const result = harvestAttribution({
				cumulative: {},
				entries: [
					{
						delta: { "out/m.luau": { s: [1] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
					{
						delta: { "out/m.luau": { s: [1, 2] } },
						testCaseId: "subtracts",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.tests).toHaveLength(2);
			expect(result.coveringTestIds).toStrictEqual({
				"out/m.luau": {
					"1": ["out/m.spec.luau::adds", "out/m.spec.luau::subtracts"],
					"2": ["out/m.spec.luau::subtracts"],
				},
			});
		});

		it("should record a test that covered no statements without crediting it", ({ expect }) => {
			expect.assertions(2);

			const result = harvestAttribution({
				cumulative: {},
				entries: [
					{ delta: {}, testCaseId: "covers nothing", testFilePath: "out/m.spec.luau" },
					{
						delta: { "out/m.luau": { s: [] } },
						testCaseId: "covers a file with no statements",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.tests.map(({ testId }) => testId)).toStrictEqual([
				"out/m.spec.luau::covers nothing",
				"out/m.spec.luau::covers a file with no statements",
			]);
			expect(result.coveringTestIds).toStrictEqual({});
		});

		it("should record the partial coverage of a test that errored mid-run", ({ expect }) => {
			expect.assertions(2);

			const result = harvestAttribution({
				cumulative: {},
				entries: [
					{
						delta: { "out/m.luau": { s: [1] } },
						testCaseId: "throws after the first assertion",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.tests).toHaveLength(1);
			expect(result.coveringTestIds["out/m.luau"]).toStrictEqual({
				"1": ["out/m.spec.luau::throws after the first assertion"],
			});
		});

		it("should mark statements hit at load but credited to no test as static", ({ expect }) => {
			expect.assertions(1);

			const result = harvestAttribution({
				cumulative: { "out/m.luau": { s: { "0": 1, "1": 1, "2": 1 } } },
				entries: [
					{
						delta: { "out/m.luau": { s: [2] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.staticStatementIds).toStrictEqual({ "out/m.luau": ["0", "1"] });
		});

		it("should treat every hit in a file with no covering test as static", ({ expect }) => {
			expect.assertions(1);

			const result = harvestAttribution({
				cumulative: { "out/m.luau": { s: { "0": 1, "1": 0 } } },
				entries: [],
				resolveTestSource: () => {
					return {
						testFileSourceHash: "hash-a",
					};
				},
			});

			expect(result.staticStatementIds).toStrictEqual({ "out/m.luau": ["0"] });
		});

		it("should produce no static entry for a file whose every hit is credited", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = harvestAttribution({
				cumulative: { "out/m.luau": { s: { "1": 1 } } },
				entries: [
					{
						delta: { "out/m.luau": { s: [1] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.staticStatementIds).toStrictEqual({});
		});

		it("should mark a statement as static when it also ran outside the tests that covered it", ({
			expect,
		}) => {
			expect.assertions(2);

			const result = harvestAttribution({
				cumulative: { "out/m.luau": { s: { "1": 3, "2": 3 } } },
				entries: [
					{
						delta: { "out/m.luau": { hits: [1, 1], s: [1, 2] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
					{
						delta: { "out/m.luau": { hits: [1, 2], s: [1, 2] } },
						testCaseId: "adds twice",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.staticStatementIds).toStrictEqual({ "out/m.luau": ["1"] });
			expect(result.coveringTestIds["out/m.luau"]).toHaveProperty("1", [
				"out/m.spec.luau::adds",
				"out/m.spec.luau::adds twice",
			]);
		});

		it("should count one hit for each statement of a record without hit counts", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = harvestAttribution({
				cumulative: { "out/m.luau": { s: { "1": 1, "2": 2 } } },
				entries: [
					{
						delta: { "out/m.luau": { s: [1, 2] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "hash-a" }),
			});

			expect(result.staticStatementIds).toStrictEqual({ "out/m.luau": ["2"] });
		});

		it("should record an empty source hash when the test file cannot be resolved", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = harvestAttribution({
				cumulative: {},
				entries: [
					{
						delta: { "out/m.luau": { s: [1] } },
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
					},
				],
				resolveTestSource: () => ({ testFileSourceHash: "" }),
			});

			expect(result.tests[0]!.testFileSourceHash).toBe("");
		});
	});

	describe(applyAttribution, () => {
		it("should write tests[] and distribute coveringTestIds into file records", ({
			expect,
		}) => {
			expect.assertions(2);

			const result = applyAttribution(exampleManifest(), {
				coveringTestIds: { "out/m.luau": { "1": ["t1"], "2": ["t1", "t2"] } },
				staticStatementIds: {},
				tests: [
					{
						testCaseId: "adds",
						testFilePath: "out/m.spec.luau",
						testFileSourceHash: "h",
						testId: "t1",
					},
				],
			});

			expect(result.tests).toStrictEqual([
				{
					testCaseId: "adds",
					testFilePath: "out/m.spec.luau",
					testFileSourceHash: "h",
					testId: "t1",
				},
			]);

			expect(result.files["out/m.luau"]!.coveringTestIds).toStrictEqual({
				"1": ["t1"],
				"2": ["t1", "t2"],
			});
		});

		it("should distribute a static-statement set onto its file record", ({ expect }) => {
			expect.assertions(1);

			const result = applyAttribution(exampleManifest(), {
				coveringTestIds: {},
				staticStatementIds: { "out/m.luau": ["0", "1"] },
				tests: [],
			});

			expect(result.files["out/m.luau"]!.staticStatementIds).toStrictEqual(["0", "1"]);
		});

		it("should ignore covering and static attribution for files absent from the manifest", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = applyAttribution(exampleManifest(), {
				coveringTestIds: { "out/ghost.luau": { "1": ["t1"] } },
				staticStatementIds: { "out/ghost.luau": ["0"] },
				tests: [],
			});

			expect(result.files["out/ghost.luau"]).toBeUndefined();
		});

		it("should drop a carried-forward coveringTestIds when this run has only static ids", ({
			expect,
		}) => {
			expect.assertions(3);

			const result = applyAttribution(warmManifest(), {
				coveringTestIds: {},
				staticStatementIds: { "out/m.luau": ["0", "1", "2"] },
				tests: [],
			});

			expect(result.files["out/m.luau"]!.coveringTestIds).toBeUndefined();
			expect(result.files["out/m.luau"]!.staticStatementIds).toStrictEqual(["0", "1", "2"]);
			expect(result.files["out/m.luau"]!.statementCount).toBe(3);
		});

		it("should drop a carried-forward staticStatementIds when this run has only covering ids", ({
			expect,
		}) => {
			expect.assertions(2);

			const result = applyAttribution(warmManifest(), {
				coveringTestIds: { "out/m.luau": { "0": ["t1"] } },
				staticStatementIds: {},
				tests: [],
			});

			expect(result.files["out/m.luau"]!.staticStatementIds).toBeUndefined();
			expect(result.files["out/m.luau"]!.coveringTestIds).toStrictEqual({ "0": ["t1"] });
		});

		it("should drop both carried-forward fields when this run attributes the file nothing", ({
			expect,
		}) => {
			expect.assertions(2);

			const result = applyAttribution(warmManifest(), {
				coveringTestIds: {},
				staticStatementIds: {},
				tests: [],
			});

			expect(result.files["out/m.luau"]!.coveringTestIds).toBeUndefined();
			expect(result.files["out/m.luau"]!.staticStatementIds).toBeUndefined();
		});
	});

	describe(mergeAttribution, () => {
		it("should concatenate tests and union per-statement covering ids", ({ expect }) => {
			expect.assertions(1);

			const merged = mergeAttribution(
				{
					coveringTestIds: { "out/m.luau": { "1": ["a"] } },
					staticStatementIds: {},
					tests: [
						{
							testCaseId: "a",
							testFilePath: "out/a.spec.luau",
							testFileSourceHash: "h",
							testId: "a",
						},
					],
				},
				{
					coveringTestIds: { "out/m.luau": { "1": ["b"], "2": ["c"] } },
					staticStatementIds: {},
					tests: [
						{
							testCaseId: "b",
							testFilePath: "out/b.spec.luau",
							testFileSourceHash: "h",
							testId: "b",
						},
					],
				},
			);

			expect(merged).toStrictEqual({
				coveringTestIds: { "out/m.luau": { "1": ["a", "b"], "2": ["c"] } },
				staticStatementIds: {},
				tests: [
					{
						testCaseId: "a",
						testFilePath: "out/a.spec.luau",
						testFileSourceHash: "h",
						testId: "a",
					},
					{
						testCaseId: "b",
						testFilePath: "out/b.spec.luau",
						testFileSourceHash: "h",
						testId: "b",
					},
				],
			});
		});

		it("should keep a static id that a test in another project covers", ({ expect }) => {
			expect.assertions(1);

			const merged = mergeAttribution(
				{
					coveringTestIds: { "out/m.luau": { "1": ["a"] } },
					staticStatementIds: { "out/m.luau": ["5", "9"] },
					tests: [],
				},
				{
					coveringTestIds: { "out/m.luau": { "5": ["b"] } },
					staticStatementIds: { "out/m.luau": ["9"] },
					tests: [],
				},
			);

			expect(merged.staticStatementIds).toStrictEqual({ "out/m.luau": ["5", "9"] });
		});

		it("should union per-file static sets across projects, sorted", ({ expect }) => {
			expect.assertions(1);

			const merged = mergeAttribution(
				{
					coveringTestIds: {},
					staticStatementIds: { "only-a.luau": ["9", "2"] },
					tests: [],
				},
				{
					coveringTestIds: {},
					staticStatementIds: { "only-b.luau": ["3"] },
					tests: [],
				},
			);

			expect(merged.staticStatementIds).toStrictEqual({
				"only-a.luau": ["2", "9"],
				"only-b.luau": ["3"],
			});
		});
	});
});
