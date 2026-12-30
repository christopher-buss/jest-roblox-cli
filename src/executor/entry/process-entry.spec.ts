import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";

import path from "node:path";
import process from "node:process";
import type { Except } from "type-fest";
import { describe, it } from "vitest";

import { clockTimingCollector } from "#test/helpers/unit/clock-timing-collector.ts";
import { createPassingResult } from "#test/helpers/unit/executor-spec-results.ts";
import { projectJob } from "#test/helpers/unit/project-job.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import type { RawBackendEntry } from "../../backends/interface.ts";
import type { GapRecord } from "../../gaps/gaps.ts";
import type { ConfiguredJob, ExecuteResult } from "../executor-types.ts";
import { type EntryContext, processOrRecoverEntry } from "./process-entry.ts";

const FAILURE_ENVELOPE = JSON.stringify({ err: "Exited with code: 1", success: false });

function createContext(): EntryContext {
	const { fileSystem, volume } = createMemoryFileSystem();
	volume.mkdirSync(process.cwd(), { recursive: true });
	return {
		backendTiming: { executionMs: 100, uploadMs: 50 },
		fileSystem,
		notices: new Set(),
		startTime: Date.now(),
		timing: clockTimingCollector(),
		tsconfigCache: new Map(),
		tsconfigReader: fromAny(() => null),
	};
}

function createJob(overrides: Partial<ConfiguredJob> = {}): ConfiguredJob {
	return projectJob({
		config: createResolvedConfig(),
		displayName: "boom",
		testFiles: ["src/b.spec.ts"],
		...overrides,
	});
}

function processEntry(
	raw: Except<RawBackendEntry, "jobIndex">,
	{ context = createContext(), job = createJob() } = {},
): ExecuteResult {
	return processOrRecoverEntry({ context, job, raw: { ...raw, jobIndex: 0 } });
}

function failureMessageOf(result: ExecuteResult): string {
	return result.result.testResults[0]!.failureMessage!;
}

describe(processOrRecoverEntry, () => {
	it("should put a parsed entry's gaps on its tests", ({ expect }) => {
		expect.assertions(3);

		const file = "src/test.spec.ts";
		const result = processEntry({
			entry: { jestOutput: JSON.stringify({ ...createPassingResult(), runner: {} }) },
			gaps: fromPartial<GapRecord>({
				attributed: [
					{ file, gaps: {} },
					{ file, gaps: { "Sound.Pitch": 1 }, position: 1, test: "Test passes" },
					{ file, gaps: {}, position: 2, test: "Test also passes" },
				],
				unattributed: {},
			}),
		});

		expect(result.result.testResults[0]!.testResults.map((test) => test.gaps)).toStrictEqual([
			{ "Sound.Pitch": 1 },
			{},
		]);
		expect(result.exitCode).toBe(1);
		expect(result.timing).not.toHaveProperty("items");
	});

	it("should put a parsed entry's host time on its file and tests", ({ expect }) => {
		expect.assertions(2);

		const file = "src/test.spec.ts";
		const result = processEntry({
			entry: { jestOutput: JSON.stringify({ ...createPassingResult(), runner: {} }) },
			gaps: {
				attributed: [
					{ file, gaps: {}, hostMs: 9 },
					{ file, gaps: {}, hostMs: 4, position: 1, test: "Test passes" },
					{ file, gaps: {}, hostMs: 5, position: 2, test: "Test also passes" },
				],
				unattributed: {},
			},
		});
		const fileResult = result.result.testResults[0]!;

		expect([
			fileResult.hostMs,
			fileResult.testResults.map((test) => test.hostMs),
		]).toStrictEqual([9, [4, 5]]);
		expect(result.timing.testsMs).toBe(15);
	});

	it("should retain file samples from a pool", ({ expect }) => {
		expect.assertions(1);

		const workItems = [
			{ filesMs: 14, setupMs: 4.5, testsMs: 3 },
			{ filesMs: 15, setupMs: 2, testsMs: 2 },
		];
		const result = processEntry({
			entry: { jestOutput: JSON.stringify(createPassingResult()) },
			timing: { items: workItems, kind: "work-items" },
		});

		expect(result.timing.items).toStrictEqual(workItems);
	});

	it("should keep file intervals together with their File Group's duration samples", ({
		expect,
	}) => {
		expect.assertions(1);

		const result = processEntry({
			entry: {
				jestOutput: JSON.stringify({
					runner: { setup: 0.005 },
					success: true,
					value: createPassingResult(),
				}),
			},
			hostTime: { attributed: [{ file: "src/test.spec.ts", gaps: {}, hostMs: 20 }] },
			timing: { fileIntervals: [{ endMs: 30, startMs: 10 }], kind: "file-group" },
		});

		expect(result.timing.items).toStrictEqual([
			{ fileIntervals: [{ endMs: 30, startMs: 10 }], filesMs: 20, setupMs: 5, testsMs: 15 },
		]);
	});

	it("should keep the slot count when an entry fails", ({ expect }) => {
		expect.assertions(1);

		const context = createContext();
		context.backendTiming.slots = 2;
		const result = processEntry({ entry: { jestOutput: FAILURE_ENVELOPE } }, { context });

		expect(result.timing).toMatchObject({ slots: 2, testsMs: 0 });
	});

	it("should locate each test of a file under a relative Rojo mount", ({ expect }) => {
		expect.assertions(1);

		const context = createContext();
		context.fileSystem.writeFileSync(
			path.join(process.cwd(), "test.project.json"),
			JSON.stringify({
				name: "app",
				tree: { $className: "DataModel", ReplicatedStorage: { $path: "src" } },
			}),
		);
		context.fileSystem.mkdirSync(path.join(process.cwd(), "src"), { recursive: true });
		context.fileSystem.writeFileSync(
			path.join(process.cwd(), "src", "init.spec.luau"),
			"return function()\n\tit('passes')\nend\n",
		);
		const testFilePath = "/ReplicatedStorage/init.spec";
		const passing = createPassingResult();
		passing.testResults[0]!.testFilePath = testFilePath;
		passing.testResults[0]!.testResults[0]!.location = { column: 0, line: 2 };
		const runner = {
			perTestCoverage: [
				{
					delta: { "init.spec.luau": { s: [1] } },
					testCaseId: "Test passes",
					testFilePath,
				},
			],
		};

		const result = processEntry(
			{ entry: { jestOutput: JSON.stringify({ ...passing, runner }) } },
			{
				context,
				job: createJob({
					config: {
						...createResolvedConfig(),
						collectPerTestCoverage: true,
						rojoProject: "test.project.json",
						rootDir: process.cwd(),
						sourceMap: true,
					},
				}),
			},
		);

		expect(result.attribution!.tests[0]!.location).toStrictEqual({ column: 0, line: 2 });
	});

	it("should leave gaps off a parsed entry that reported none", ({ expect }) => {
		expect.assertions(2);

		const result = processEntry({
			entry: { jestOutput: JSON.stringify({ ...createPassingResult(), runner: {} }) },
		});

		expect(result.result.testResults[0]).not.toHaveProperty("gaps");
		expect(result.exitCode).toBe(0);
	});

	it("should put a recovered entry's gaps on its file", ({ expect }) => {
		expect.assertions(1);

		const result = processEntry({
			entry: { jestOutput: FAILURE_ENVELOPE },
			gaps: { attributed: [], unattributed: { script: 2 } },
		});

		expect(result.result.testResults[0]!.gaps).toStrictEqual({ script: 2 });
	});

	it("should keep the blocked notice on a parsed entry", ({ expect }) => {
		expect.assertions(3);

		const result = processEntry({
			blockedNotice: "notice",
			entry: { jestOutput: JSON.stringify({ ...createPassingResult(), runner: {} }) },
		});

		expect(result.result.testResults[0]).not.toHaveProperty("gaps");
		expect(result.exitCode).toBe(0);
		expect(result.blockedNotice).toBe("notice");
	});

	it("should put the run's gaps and notice on a recovered entry", ({ expect }) => {
		expect.assertions(2);

		const result = processEntry({
			blockedNotice: "notice",
			entry: { jestOutput: FAILURE_ENVELOPE },
			gaps: { attributed: [], unattributed: { script: 2 } },
		});

		expect(result.result.testResults[0]!.gaps).toStrictEqual({ script: 2 });
		expect(result.blockedNotice).toBe("notice");
	});

	it("should use the exec-error result contract on the synthetic failure (failureMessage + empty testResults, counts stay 0)", ({
		expect,
	}) => {
		expect.assertions(4);

		const result = processEntry({ entry: { jestOutput: FAILURE_ENVELOPE } });

		expect(result.result.success).toBeFalse();
		expect(result.result.numFailedTests).toBe(0);
		expect(failureMessageOf(result)).toContain("Exited with code: 1");
		expect(result.result.testResults[0]!.testResults).toHaveLength(0);
	});

	it("should keep the raw error message when it is not an exit-code transport error", ({
		expect,
	}) => {
		expect.assertions(1);

		const result = processEntry({
			entry: {
				bannerOutput: JSON.stringify([{ message: "noise", messageType: 0, timestamp: 0 }]),
				jestOutput: JSON.stringify({
					err: "Resolver crashed: invalid jest path",
					success: false,
				}),
			},
		});

		expect(failureMessageOf(result)).toBe("Resolver crashed: invalid jest path");
	});

	it("should fall back to the host's own report when bannerOutput entries are all blank", ({
		expect,
	}) => {
		expect.assertions(2);

		const result = processEntry({
			entry: {
				bannerOutput: JSON.stringify([{ message: "  ", messageType: 0, timestamp: 0 }]),
				jestOutput: FAILURE_ENVELOPE,
			},
		});

		expect(failureMessageOf(result)).toStartWith(
			"Jest exited before returning a result, and no cause was captured.",
		);
		expect(failureMessageOf(result)).toEndWith("Exited with code: 1");
	});

	it("should name the package, project and selected test files the host dispatched", ({
		expect,
	}) => {
		expect.assertions(2);

		const result = processEntry(
			{ entry: { jestOutput: FAILURE_ENVELOPE } },
			{
				job: createJob({
					displayName: "unit",
					pkg: "@scope/boom",
					testFiles: ["src/a.spec.ts", "src/b.spec.ts"],
				}),
			},
		);

		expect(failureMessageOf(result)).toContain("Project      @scope/boom › unit");
		expect(failureMessageOf(result)).toContain("Test files   2 selected by the host");
	});

	it("should carry the runner's phase and capture state into the report", ({ expect }) => {
		expect.assertions(2);

		const result = processEntry({
			entry: {
				jestOutput: JSON.stringify({
					err: "Exited with code: 1",
					runner: { captureInstalled: false, phase: "resolveJest" },
					success: false,
				}),
			},
		});

		expect(failureMessageOf(result)).toContain("Phase        resolving the Jest module");
		expect(failureMessageOf(result)).toContain(
			"Capture      stdout/stderr interception could not be installed",
		);
	});

	it("should compose failureMessage from bannerOutput when error is exit-code-only", ({
		expect,
	}) => {
		expect.assertions(3);

		const bannerOutput = JSON.stringify([
			{ message: "No tests found in /repo/packages/foo", messageType: 0, timestamp: 0 },
		]);
		const failureMessage = failureMessageOf(
			processEntry({ entry: { bannerOutput, jestOutput: FAILURE_ENVELOPE } }),
		);

		expect(failureMessage).toContain("No tests found in /repo/packages/foo");
		expect(failureMessage).toContain("Exited with code: 1");
		expect(failureMessage.indexOf("No tests found")).toBeLessThan(
			failureMessage.indexOf("Exited with code: 1"),
		);
	});

	it("should attach the rawResult's fallbackGameOutput to the synthetic failure", ({
		expect,
	}) => {
		expect.assertions(1);

		const result = processEntry(
			{ entry: { jestOutput: FAILURE_ENVELOPE }, fallbackGameOutput: "[{}]" },
			{ context: createContext() },
		);

		expect(result.gameOutput).toBe("[{}]");
	});

	it("should rethrow non-LuauScriptError failures so unexpected internal errors still surface", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(() => processEntry({ entry: { jestOutput: "{}" } })).toThrow(/Invalid Jest result/);
	});
});
