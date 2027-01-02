import { fromPartial } from "@total-typescript/shoehorn";

import { assert, describe, it } from "vitest";

import { EXEC_ERROR_RESULT, TIMED_OUT_RESULT } from "#test/helpers/unit/format/error-results.ts";
import { FAILING_RESULT, MIXED_RESULT, PASSING_RESULT } from "#test/helpers/unit/format/results.ts";
import { posixRoot } from "#test/helpers/unit/posix-root.ts";
import type { SourceMapper } from "../source-mapper/index.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import { formatAnnotations, formatJobSummary, resolveGitHubActions } from "./github-actions.ts";

function resolveContext(
	...args: Parameters<typeof resolveGitHubActions>
): ReturnType<typeof resolveGitHubActions>["context"] {
	return resolveGitHubActions(...args).context;
}

const ANNOTATION_LINE = /^::error (?<properties>[^:]*)::(?<message>.*)$/;

interface DecodedAnnotation {
	col?: number;
	file: string;
	line?: number;
	message: string;
	title: string;
}

function decode(value: string): string {
	return value
		.replaceAll("%0D", "\r")
		.replaceAll("%0A", "\n")
		.replaceAll("%3A", ":")
		.replaceAll("%2C", ",")
		.replaceAll("%25", "%");
}

function collectAnnotations(
	...args: Parameters<typeof formatAnnotations>
): Array<DecodedAnnotation> {
	const output = formatAnnotations(...args);
	if (output === "") {
		return [];
	}

	return output.split("\n").map((command) => {
		const groups = ANNOTATION_LINE.exec(command)?.groups;
		assert(groups?.["properties"] !== undefined && groups["message"] !== undefined);
		const properties = new Map(
			groups["properties"].split(",").map((pair) => {
				const index = pair.indexOf("=");
				return [pair.slice(0, index), decode(pair.slice(index + 1))] as const;
			}),
		);
		const line = properties.get("line");
		const col = properties.get("col");
		return {
			...(col === undefined ? {} : { col: Number(col) }),
			file: properties.get("file") ?? "",
			...(line === undefined ? {} : { line: Number(line) }),
			message: decode(groups["message"]),
			title: properties.get("title") ?? "",
		};
	});
}

function singleFailure({
	fullName,
	message,
	testFilePath,
}: {
	fullName: string;
	message: string;
	testFilePath: string;
}): JestResult {
	return {
		numFailedTests: 1,
		numPassedTests: 0,
		numPendingTests: 0,
		numTotalTests: 1,
		startTime: 0,
		success: false,
		testResults: [
			{
				numFailingTests: 1,
				numPassingTests: 0,
				numPendingTests: 0,
				testFilePath,
				testResults: [
					{
						ancestorTitles: [],
						failureMessages: [message],
						fullName,
						status: "failed",
						title: fullName,
					},
				],
			},
		],
	};
}

describe("github-actions", () => {
	describe("formatAnnotations workflow commands", () => {
		it("should percent-encode percent, CR and LF in the message", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatAnnotations(
					singleFailure({
						fullName: "t",
						message: "100% done\r\nNext line",
						testFilePath: "src/test.ts",
					}),
					{},
				),
			).toBe("::error file=src/test.ts,title=t::100%25 done%0D%0ANext line");
		});

		it("should percent-encode percent, CR, LF, colon and comma in properties", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatAnnotations(
					singleFailure({
						fullName: "a%b\r\nc:d,e",
						message: "x",
						testFilePath: "a%b\r\nc:d,e",
					}),
					{},
				),
			).toBe("::error file=a%25b%0D%0Ac%3Ad%2Ce,title=a%25b%0D%0Ac%3Ad%2Ce::x");
		});

		it("should pass normal text through unchanged", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatAnnotations(
					singleFailure({
						fullName: "hello world",
						message: "hello world",
						testFilePath: "src/test.ts",
					}),
					{},
				),
			).toBe("::error file=src/test.ts,title=hello world::hello world");
		});

		it("should produce ::error workflow command with file, line, col, and title", ({
			expect,
		}) => {
			expect.assertions(1);

			const sourceMapper: SourceMapper = fromPartial({
				mapFailureWithLocations: () => {
					return {
						locations: [
							{
								luauLine: 1,
								luauPath: "x.luau",
								tsColumn: 5,
								tsLine: 10,
								tsPath: "src/test.ts",
							},
						],
						message: "mapped",
					};
				},
			});

			expect(
				formatAnnotations(
					singleFailure({
						fullName: "TestSuite > should work",
						message: "Expected 1 to be 2",
						testFilePath: "src/test.spec.ts",
					}),
					{ sourceMapper },
				),
			).toBe(
				"::error file=src/test.ts,line=10,col=5,title=TestSuite > should work::Expected 1 to be 2",
			);
		});

		it("should omit col when only a line is known", ({ expect }) => {
			expect.assertions(1);

			const sourceMapper: SourceMapper = fromPartial({
				mapFailureWithLocations: () => {
					return {
						locations: [{ luauLine: 5, luauPath: "src/test.luau" }],
						message: "mapped",
					};
				},
			});

			expect(
				formatAnnotations(
					singleFailure({
						fullName: "t",
						message: "Error occurred",
						testFilePath: "src/test.spec.ts",
					}),
					{
						sourceMapper,
					},
				),
			).toBe("::error file=src/test.luau,line=5,title=t::Error occurred");
		});
	});

	describe("formatAnnotations annotations", () => {
		it("should return empty array for passing results", ({ expect }) => {
			expect.assertions(1);

			const annotations = collectAnnotations(PASSING_RESULT, {});

			expect(annotations).toStrictEqual([]);
		});

		it("should create annotation for failed test with mapped TS location", ({ expect }) => {
			expect.assertions(3);

			const sourceMapper: SourceMapper = fromPartial({
				mapFailureWithLocations: () => {
					return {
						locations: [
							{
								luauLine: 41,
								luauPath: "out/player.spec.luau",
								tsColumn: 3,
								tsLine: 29,
								tsPath: "src/player.spec.ts",
							},
						],
						message: "mapped message",
					};
				},
			});

			const annotations = collectAnnotations(FAILING_RESULT, { sourceMapper });

			expect(annotations).toHaveLength(2);
			expect(annotations[0]).toMatchObject({
				col: 3,
				file: "src/player.spec.ts",
				line: 29,
				title: "Player should have health",
			});
			expect(annotations[1]).toMatchObject({
				file: "src/player.spec.ts",
				title: "Player should be alive",
			});
		});

		it("should fall back to testFilePath when no sourceMapper", ({ expect }) => {
			expect.assertions(2);

			const annotations = collectAnnotations(FAILING_RESULT, {});

			expect(annotations).toHaveLength(2);
			expect(annotations[0]).toMatchObject({
				file: "src/player.spec.ts",
				title: "Player should have health",
			});
		});

		it("should create annotation for exec-error file", ({ expect }) => {
			expect.assertions(2);

			const annotations = collectAnnotations(EXEC_ERROR_RESULT, {});

			expect(annotations).toHaveLength(1);
			expect(annotations[0]).toMatchObject({
				file: "shared/react/features/windows/__tests__/unit-menu-app.test",
				title: "Test suite failed to run",
			});
		});

		it("should title a timed-out annotation after the budget", ({ expect }) => {
			expect.assertions(1);

			const annotations = collectAnnotations(TIMED_OUT_RESULT, {});

			expect(annotations[0]).toMatchObject({ title: "Test suite timed out" });
		});

		it("should title a timed-out job-summary failure after the budget", ({ expect }) => {
			expect.assertions(2);

			const summary = formatJobSummary(TIMED_OUT_RESULT, {});

			expect(summary).toContain("Test suite timed out");
			expect(summary).not.toContain("Test suite failed to run");
		});

		it("should handle failed test with empty failureMessages and skip sourceMapper", ({
			expect,
		}) => {
			expect.assertions(2);

			const sourceMapper: SourceMapper = fromPartial({
				mapFailureWithLocations: () => {
					return {
						locations: [{ luauLine: 1, luauPath: "x.luau", tsLine: 1, tsPath: "x.ts" }],
						message: "mapped",
					};
				},
			});

			const result: JestResult = {
				numFailedTests: 1,
				numPassedTests: 0,
				numPendingTests: 0,
				numTotalTests: 1,
				startTime: 0,
				success: false,
				testResults: [
					{
						numFailingTests: 1,
						numPassingTests: 0,
						numPendingTests: 0,
						testFilePath: "src/test.spec.ts",
						testResults: [
							{
								ancestorTitles: [],
								failureMessages: [],
								fullName: "should fail",
								status: "failed",
								title: "should fail",
							},
						],
					},
				],
			};

			const annotations = collectAnnotations(result, { sourceMapper });

			expect(annotations).toHaveLength(1);
			expect(annotations[0]).toMatchObject({ file: "src/test.spec.ts", message: "" });
		});

		it("should fall back to testFilePath when mapper returns empty locations", ({ expect }) => {
			expect.assertions(1);

			const sourceMapper: SourceMapper = fromPartial({
				mapFailureWithLocations: () => ({ locations: [], message: "mapped" }),
			});

			const annotations = collectAnnotations(FAILING_RESULT, { sourceMapper });

			expect(annotations[0]).toMatchObject({ file: "src/player.spec.ts" });
		});

		it("should use Luau location when mapper returns no TS path", ({ expect }) => {
			expect.assertions(2);

			const sourceMapper: SourceMapper = fromPartial({
				mapFailureWithLocations: () => {
					return {
						locations: [{ luauLine: 15, luauPath: "lib/test.spec.luau" }],
						message: "mapped",
					};
				},
			});

			const annotations = collectAnnotations(FAILING_RESULT, { sourceMapper });

			expect(annotations[0]).toMatchObject({
				file: "lib/test.spec.luau",
				line: 15,
			});
			expect(annotations[0]!.col).toBeUndefined();
		});

		it("should make paths relative to GITHUB_WORKSPACE", ({ expect }) => {
			expect.assertions(1);

			const result: JestResult = {
				numFailedTests: 1,
				numPassedTests: 0,
				numPendingTests: 0,
				numTotalTests: 1,
				startTime: 0,
				success: false,
				testResults: [
					{
						numFailingTests: 1,
						numPassingTests: 0,
						numPendingTests: 0,
						testFilePath: "/home/runner/work/project/src/test.spec.ts",
						testResults: [
							{
								ancestorTitles: [],
								failureMessages: ["error"],
								fullName: "should fail",
								status: "failed",
								title: "should fail",
							},
						],
					},
				],
			};

			const annotations = collectAnnotations(result, {
				workspace: posixRoot("/home/runner/work/project"),
			});

			expect(annotations[0]!.file).toBe("src/test.spec.ts");
		});

		it("should normalize a trailing slash in GITHUB_WORKSPACE", ({ expect }) => {
			expect.assertions(1);

			const result = {
				...FAILING_RESULT,
				testResults: [
					{
						...FAILING_RESULT.testResults[0]!,
						testFilePath: "/home/runner/work/project/src/test.spec.ts",
					},
				],
			} satisfies JestResult;
			const options = resolveContext({
				environment: {
					GITHUB_WORKSPACE: "/home/runner/work/project/",
				},
				sourceMapper: undefined,
				userOptions: {},
			});

			expect(collectAnnotations(result, options)[0]!.file).toBe("src/test.spec.ts");
		});

		it.for([
			{
				name: "a lower-case drive letter",
				testFilePath: "D:\\a\\repo\\src\\test.spec.ts",
				workspace: "d:\\a\\repo",
			},
			{
				name: "a drive-less file path",
				testFilePath: "/a/repo/src/test.spec.ts",
				workspace: "D:\\a\\repo",
			},
		])(
			"should make a Windows path relative across $name",
			({ testFilePath, workspace }, { expect }) => {
				expect.assertions(1);

				const result = {
					...FAILING_RESULT,
					testResults: [{ ...FAILING_RESULT.testResults[0]!, testFilePath }],
				} satisfies JestResult;
				const options = resolveContext({
					environment: { GITHUB_WORKSPACE: workspace },
					sourceMapper: undefined,
					userOptions: {},
				});

				expect(collectAnnotations(result, options)[0]!.file).toBe("src/test.spec.ts");
			},
		);

		it("should preserve an absolute path when GITHUB_WORKSPACE is unavailable", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = {
				...FAILING_RESULT,
				testResults: [
					{
						...FAILING_RESULT.testResults[0]!,
						testFilePath: "/home/runner/work/project/src/test.spec.ts",
					},
				],
			} satisfies JestResult;

			expect(collectAnnotations(result, {})[0]!.file).toBe(
				"/home/runner/work/project/src/test.spec.ts",
			);
		});
	});

	describe(formatAnnotations, () => {
		it("should join all annotations as workflow commands", ({ expect }) => {
			expect.assertions(2);

			const output = formatAnnotations(FAILING_RESULT, {});

			expect(output).toContain("::error file=src/player.spec.ts");
			expect(output.split("\n").filter((line) => line.startsWith("::error"))).toHaveLength(2);
		});

		it("should return empty string for passing results", ({ expect }) => {
			expect.assertions(1);

			expect(formatAnnotations(PASSING_RESULT, {})).toBe("");
		});
	});

	describe(formatJobSummary, () => {
		it("should pluralize file and skipped-test counts", ({ expect }) => {
			expect.assertions(1);

			const summary = formatJobSummary(
				{
					...MIXED_RESULT,
					numPendingTests: 2,
					testResults: [...MIXED_RESULT.testResults, ...MIXED_RESULT.testResults],
				},
				{},
			);

			expect(summary).toContain(
				"- **Test Files**: ❌ **2 failures** · ✅ **2 passes** · 4 total\n" +
					"- **Test Results**: ❌ **1 failure** · ✅ **4 passes** · 5 total\n" +
					"- **Other**: 2 skips · 2 total",
			);
		});

		it("should count an all-skipped file as skipped, not passed", ({ expect }) => {
			expect.assertions(1);

			const summary = formatJobSummary(
				fromPartial({
					numFailedTests: 0,
					numPassedTests: 1,
					numPendingTests: 1,
					numTotalTests: 2,
					testResults: [
						{
							numFailingTests: 0,
							numPassingTests: 1,
							numPendingTests: 0,
							testResults: [],
						},
						{
							numFailingTests: 0,
							numPassingTests: 0,
							numPendingTests: 1,
							testResults: [],
						},
					],
				}),
				{},
			);

			expect(summary).toContain("- **Test Files**: ✅ **1 pass** · 1 skip · 2 total\n");
		});

		it("should pluralize skipped file counts", ({ expect }) => {
			expect.assertions(1);

			const skippedFile = {
				numFailingTests: 0,
				numPassingTests: 0,
				numPendingTests: 1,
				testResults: [],
			};
			const summary = formatJobSummary(
				fromPartial({
					numFailedTests: 0,
					numPassedTests: 0,
					numPendingTests: 2,
					numTotalTests: 2,
					testResults: [skippedFile, skippedFile],
				}),
				{},
			);

			expect(summary).toContain("- **Test Files**: 2 skips · 2 total\n");
		});

		it("should render pass/fail/skip counts in stats section", ({ expect }) => {
			expect.assertions(3);

			const summary = formatJobSummary(PASSING_RESULT, {});

			expect(summary).toContain("3 passes");
			expect(summary).toContain("Test Files");
			expect(summary).toContain("Test Results");
		});

		it("should list failures with test names", ({ expect }) => {
			expect.assertions(2);

			const summary = formatJobSummary(FAILING_RESULT, {});

			expect(summary).toContain("Player should have health");
			expect(summary).toContain("Player should be alive");
		});

		it("should include file links when server/repo/sha available", ({ expect }) => {
			expect.assertions(1);

			const summary = formatJobSummary(FAILING_RESULT, {
				repository: "owner/repo",
				serverUrl: "https://github.com",
				sha: "abc123",
				workspace: posixRoot("/work"),
			});

			expect(summary).toContain(
				"https://github.com/owner/repo/blob/abc123/src/player.spec.ts",
			);
		});

		it("should work without file links", ({ expect }) => {
			expect.assertions(3);

			const summary = formatJobSummary(FAILING_RESULT, {});

			expect(summary).toContain("Player should have health");
			expect(summary).toContain("- **Player should have health** in src/player.spec.ts");
			expect(summary).not.toContain("https://");
		});

		it.for([
			{ repository: "owner/repo", serverUrl: "https://github.com" },
			{ repository: "owner/repo", sha: "abc123" },
			{ serverUrl: "https://github.com", sha: "abc123" },
		])("should omit file links when any permalink field is missing", (options, { expect }) => {
			expect.assertions(1);

			expect(formatJobSummary(FAILING_RESULT, options)).toContain(
				"- **Player should have health** in src/player.spec.ts",
			);
		});

		it("should include exec-error files in failure list", ({ expect }) => {
			expect.assertions(1);

			const summary = formatJobSummary(EXEC_ERROR_RESULT, {});

			expect(summary).toContain("Test suite failed to run");
		});

		it("should show pending count when present", ({ expect }) => {
			expect.assertions(1);

			const summary = formatJobSummary(MIXED_RESULT, {});

			expect(summary).toContain("1 skip");
		});

		it("should show todo count in other section", ({ expect }) => {
			expect.assertions(2);

			const result = {
				...PASSING_RESULT,
				numTodoTests: 1,
			} satisfies JestResult;

			const summary = formatJobSummary(result, {});

			expect(summary).toContain("1 todo");
			expect(summary).toContain("**Other**");
		});

		it("should combine pending and todo in other section", ({ expect }) => {
			expect.assertions(1);

			const result = {
				...MIXED_RESULT,
				numTodoTests: 3,
			} satisfies JestResult;

			const summary = formatJobSummary(result, {});

			expect(summary).toContain("1 skip · 3 todos · 4 total");
		});

		it("should omit an explicit zero todo count", ({ expect }) => {
			expect.assertions(1);

			expect(formatJobSummary({ ...PASSING_RESULT, numTodoTests: 0 }, {})).toBe(
				formatJobSummary(PASSING_RESULT, {}),
			);
		});
	});

	describe("formatAnnotations snapshots", () => {
		it("should format failing result annotations", ({ expect }) => {
			expect.assertions(1);

			expect(formatAnnotations(FAILING_RESULT, {})).toMatchInlineSnapshot(`
			"::error file=src/player.spec.ts,title=Player should have health::expect(received).toBe(expected)%0A%0AExpected: 100%0AReceived: 0
			::error file=src/player.spec.ts,title=Player should be alive::expect(received).toBe(expected)%0A%0AExpected: true%0AReceived: false"
		`);
		});

		it("should format exec-error annotations", ({ expect }) => {
			expect.assertions(1);

			expect(formatAnnotations(EXEC_ERROR_RESULT, {})).toMatchInlineSnapshot(
				'"::error file=shared/react/features/windows/__tests__/unit-menu-app.test,title=Test suite failed to run::  ● Test suite failed to run%0A%0A    ReplicatedStorage.rbxts_include.node_modules.@rbxts-js.JestRuntime:1183: ReplicatedStorage.rbxts_include.node_modules.@rbxts-js.JestRuntime:1951: Require-by-string is not enabled for use inside Jest at this time.%0A%0A      ReplicatedStorage.rbxts_include.node_modules.@rbxts-js.JestRuntime:1183 function requireModule%0A      ReplicatedStorage.rbxts_include.node_modules.@rbxts-js.JestCircus:114%0A"',
			);
		});
	});

	describe("formatJobSummary snapshots", () => {
		it("should format passing result summary", ({ expect }) => {
			expect.assertions(1);

			expect(formatJobSummary(PASSING_RESULT, {})).toMatchInlineSnapshot(`
			"## Test Results

			### Summary

			- **Test Files**: ✅ **1 pass** · 1 total
			- **Test Results**: ✅ **3 passes** · 3 total
			"
		`);
		});

		it("should format failing result summary", ({ expect }) => {
			expect.assertions(1);

			expect(formatJobSummary(FAILING_RESULT, {})).toMatchInlineSnapshot(`
			"## Test Results

			### Summary

			- **Test Files**: ❌ **1 failure** · 1 total
			- **Test Results**: ❌ **2 failures** · ✅ **1 pass** · 3 total

			### Failures

			- **Player should have health** in src/player.spec.ts
			- **Player should be alive** in src/player.spec.ts
			"
		`);
		});

		it("should format mixed result summary", ({ expect }) => {
			expect.assertions(1);

			expect(formatJobSummary(MIXED_RESULT, {})).toMatchInlineSnapshot(`
			"## Test Results

			### Summary

			- **Test Files**: ❌ **1 failure** · ✅ **1 pass** · 2 total
			- **Test Results**: ❌ **1 failure** · ✅ **4 passes** · 5 total
			- **Other**: 1 skip · 1 total

			### Failures

			- **Game should end** in src/game.spec.ts
			"
		`);
		});

		it("should format failing result with file links", ({ expect }) => {
			expect.assertions(1);

			expect(
				formatJobSummary(FAILING_RESULT, {
					repository: "owner/repo",
					serverUrl: "https://github.com",
					sha: "abc123",
				}),
			).toMatchInlineSnapshot(`
			"## Test Results

			### Summary

			- **Test Files**: ❌ **1 failure** · 1 total
			- **Test Results**: ❌ **2 failures** · ✅ **1 pass** · 3 total

			### Failures

			- **Player should have health** in [src/player.spec.ts](https://github.com/owner/repo/blob/abc123/src/player.spec.ts)
			- **Player should be alive** in [src/player.spec.ts](https://github.com/owner/repo/blob/abc123/src/player.spec.ts)
			"
		`);
		});

		it("should format exec-error summary", ({ expect }) => {
			expect.assertions(1);

			expect(formatJobSummary(EXEC_ERROR_RESULT, {})).toMatchInlineSnapshot(`
			"## Test Results

			### Summary

			- **Test Files**: ❌ **1 failure** · 1 total
			- **Test Results**: 0 total

			### Failures

			- **Test suite failed to run** in shared/react/features/windows/__tests__/unit-menu-app.test
			"
		`);
		});
	});

	describe(resolveGitHubActions, () => {
		it("should write annotations and the summary to GITHUB_STEP_SUMMARY by default", ({
			expect,
		}) => {
			expect.assertions(2);

			const result = resolveGitHubActions({
				environment: { GITHUB_STEP_SUMMARY: "/tmp/summary.md" },
				sourceMapper: undefined,
				userOptions: {},
			});

			expect(result.annotations).toBeTrue();
			expect(result.jobSummaryPath).toBe("/tmp/summary.md");
		});

		it("should prefer the configured summary path over the environment", ({ expect }) => {
			expect.assertions(1);

			const result = resolveGitHubActions({
				environment: { GITHUB_STEP_SUMMARY: "/tmp/summary.md" },
				sourceMapper: undefined,
				userOptions: { jobSummary: { outputPath: "/out.md" } },
			});

			expect(result.jobSummaryPath).toBe("/out.md");
		});

		it("should write neither when both are turned off", ({ expect }) => {
			expect.assertions(2);

			const result = resolveGitHubActions({
				environment: { GITHUB_STEP_SUMMARY: "/tmp/summary.md" },
				sourceMapper: undefined,
				userOptions: { displayAnnotations: false, jobSummary: { enabled: false } },
			});

			expect(result.annotations).toBeFalse();
			expect(result.jobSummaryPath).toBeUndefined();
		});
	});

	describe("resolveGitHubActions context", () => {
		it("should use env var defaults when no user options provided", ({ expect }) => {
			expect.assertions(4);

			const result = resolveContext({
				environment: {
					GITHUB_REPOSITORY: "owner/repo",
					GITHUB_SERVER_URL: "https://github.com",
					GITHUB_SHA: "abc123",
					GITHUB_STEP_SUMMARY: "/tmp/summary.md",
					GITHUB_WORKSPACE: "/home/runner/work",
				},
				sourceMapper: undefined,
				userOptions: {},
			});

			expect(result.repository).toBe("owner/repo");
			expect(result.serverUrl).toBe("https://github.com");
			expect(result.sha).toBe("abc123");
			expect(result.workspace).toBe(posixRoot("/home/runner/work"));
		});

		it("should override env vars with user options", ({ expect }) => {
			expect.assertions(2);

			const result = resolveContext({
				environment: {
					GITHUB_REPOSITORY: "owner/repo",
					GITHUB_WORKSPACE: "/home/runner/work",
				},
				sourceMapper: undefined,
				userOptions: {
					jobSummary: {
						fileLinks: {
							repository: "custom/repo",
							workspacePath: "/custom/path",
						},
					},
				},
			});

			expect(result.repository).toBe("custom/repo");
			expect(result.workspace).toBe(posixRoot("/custom/path"));
		});

		it("should pass through sourceMapper", ({ expect }) => {
			expect.assertions(1);

			const sourceMapper: SourceMapper = fromPartial({
				mapFailureWithLocations: () => ({ locations: [], message: "" }),
			});

			const result = resolveContext({
				environment: {},
				sourceMapper,
				userOptions: {},
			});

			expect(result.sourceMapper).toBe(sourceMapper);
		});
	});
});
