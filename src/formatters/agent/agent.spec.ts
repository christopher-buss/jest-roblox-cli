import { fromPartial } from "@total-typescript/shoehorn";

import { it as baseIt, describe } from "vitest";

import {
	EXEC_ERROR_RESULT,
	LOADSTRING_ERROR_RESULT,
	MIXED_WITH_EXEC_ERROR_RESULT,
	TIMED_OUT_RESULT,
} from "#test/helpers/unit/format/error-results.ts";
import {
	createTestCase,
	FAILING_RESULT,
	MIXED_RESULT,
	PASSING_RESULT,
	SKIPPED_RESULT,
	SNAPSHOT_FAILING_RESULT,
} from "#test/helpers/unit/format/results.ts";
import { createSingleFileResult, failingFileResult } from "#test/helpers/unit/spec-format.ts";
import { loadCallerSourceMaps, warmUp } from "#test/helpers/unit/warm-up.ts";
import type { JestResult } from "../../types/jest-result-types.ts";
import { type AgentOptions, formatAgent, formatAgentMultiProject } from "./agent.ts";

const it = baseIt.extend(
	"warm",
	{ auto: true, scope: "file" },
	warmUp(() => {
		loadCallerSourceMaps();
	}),
);

describe("agent", () => {
	describe("formatAgent summary", () => {
		it("should show file and test counts when all tests pass", ({ expect }) => {
			expect.assertions(1);

			const result = createSingleFileResult({ numPassedTests: 3, numTotalTests: 3 });
			const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

			expect(output).toBe(" Test Files  1 passed (1)\n      Tests  3 passed (3)");
		});

		it("should show type errors line when typeErrorCount is 0", ({ expect }) => {
			expect.assertions(1);

			const result = createSingleFileResult({ numPassedTests: 3, numTotalTests: 3 });
			const output = formatAgent(result, {
				maxFailures: 10,
				rootDir: "/project",
				typeErrorCount: 0,
			});

			expect(output).toContain("Type Errors  no errors");
		});

		it("should show failed count when typeErrorCount is 1", ({ expect }) => {
			expect.assertions(1);

			const result = createSingleFileResult({ numPassedTests: 3, numTotalTests: 3 });
			const output = formatAgent(result, {
				maxFailures: 10,
				rootDir: "/project",
				typeErrorCount: 1,
			});

			expect(output).toContain("Type Errors  1 failed");
		});

		it("should show type error count when typeErrorCount > 1", ({ expect }) => {
			expect.assertions(1);

			const result = createSingleFileResult({ numPassedTests: 3, numTotalTests: 3 });
			const output = formatAgent(result, {
				maxFailures: 10,
				rootDir: "/project",
				typeErrorCount: 2,
			});

			expect(output).toContain("Type Errors  2 failed");
		});

		it("should omit type errors line when typeErrorCount is undefined", ({ expect }) => {
			expect.assertions(1);

			const result = createSingleFileResult({ numPassedTests: 3, numTotalTests: 3 });
			const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

			expect(output).not.toContain("Type Errors");
		});

		it("should show failed and passed file counts", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain(" Test Files  1 failed (1)");
		});

		it("should count a wholly skipped file in the skipped bucket", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(SKIPPED_RESULT, { maxFailures: 10, rootDir: "/project" });

			expect(output).toContain(" Test Files  1 passed | 2 skipped (3)");
		});

		it("should show failed, passed, and skipped test counts", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(MIXED_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("      Tests  1 failed | 4 passed | 1 skipped (6)");
		});

		it("should show only failed counts when nothing passes", ({ expect }) => {
			expect.assertions(1);

			const failedTest = createTestCase({
				failureMessages: ["Error"],
				status: "failed",
				title: "should fail",
			});
			const result = failingFileResult("/project/src/test.spec.ts", [failedTest]);

			const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

			expect(output).toContain("      Tests  1 failed (1)");
		});

		it("should include exec errors in failed file count", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(MIXED_WITH_EXEC_ERROR_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain(" Test Files  1 failed | 1 passed (2)");
		});
	});

	describe("formatAgent file headers", () => {
		it("should show file header with test count and failure count", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain(" ❯ src/player.spec.ts (3 tests | 2 failed)");
		});

		it("should list each failed test with x marker", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("   × should have health");
			expect(output).toContain("   × should be alive");
		});

		it("should include duration on failed test lines", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("   × should have health 5ms");
		});

		it("should omit duration when test duration is undefined", ({ expect }) => {
			expect.assertions(1);

			const failedTest = createTestCase({
				duration: undefined,
				failureMessages: ["Error"],
				status: "failed",
				title: "should work",
			});
			const result = failingFileResult("/project/src/test.spec.ts", [failedTest]);

			const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

			expect(output).toContain("   × should work\n");
		});

		it("should show suite failed to run for exec errors", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(EXEC_ERROR_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("(suite failed to run)");
		});

		it("should only show files with failures", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgent(MIXED_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain(" ❯ src/game.spec.ts");
			expect(output).not.toContain("src/utils.spec.ts");
		});
	});

	describe("formatAgent separator", () => {
		it("should show Failed Tests N separator before failure details", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("⎯⎯⎯ Failed Tests 2 ⎯⎯⎯");
		});

		it("should not show separator when all tests pass", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(PASSING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).not.toContain("Failed Tests");
		});
	});

	describe("formatAgent failure details", () => {
		it("should show FAIL with ancestor chain using > separator", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain(" FAIL src/player.spec.ts > Player > should have health");
		});

		it("should show Expected/Received labels", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("Expected: 100");
			expect(output).toContain("Received: 0");
		});

		it("should use singular labels and preserve the full ancestor chain", ({ expect }) => {
			expect.assertions(2);

			const result = createSingleFileResult({
				numFailedTests: 1,
				numPassedTests: 0,
				numTotalTests: 1,
				success: false,
				testResults: [
					{
						numFailingTests: 1,
						numPassingTests: 0,
						numPendingTests: 0,
						testFilePath: "/project/src/player.spec.ts",
						testResults: [
							createTestCase({
								ancestorTitles: ["Player", "health"],
								failureMessages: ["Expected: 100\nReceived: 0"],
								status: "failed",
							}),
						],
					},
				],
			});

			const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

			expect(output).toContain("(1 test | 1 failed)");
			expect(output).toContain("Player > health > should pass");
		});

		it.for(["Expected: 100", "Received: 0"])(
			"should preserve an incomplete expectation as raw output: %s",
			(message, { expect }) => {
				expect.assertions(2);

				const result = createSingleFileResult({
					numFailedTests: 1,
					numPassedTests: 0,
					numTotalTests: 1,
					success: false,
					testResults: [
						{
							numFailingTests: 1,
							numPassingTests: 0,
							numPendingTests: 0,
							testFilePath: "/project/src/player.spec.ts",
							testResults: [
								createTestCase({ failureMessages: [message], status: "failed" }),
							],
						},
					],
				});

				const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

				expect(output).toContain(message);
				expect(output).not.toContain("undefined");
			},
		);

		it("should render snapshot diff", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgent(SNAPSHOT_FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("- Snapshot  - 2");
			expect(output).toContain('+   "health": 150,');
		});

		it("should not duplicate source location in snapshot diff", ({ expect }) => {
			expect.assertions(2);

			const result = createSingleFileResult({
				numFailedTests: 1,
				numPassedTests: 0,
				success: false,
				testResults: [
					{
						numFailingTests: 1,
						numPassingTests: 0,
						numPendingTests: 0,
						testFilePath: "/project/src/traits.spec.ts",
						testResults: [
							createTestCase({
								ancestorTitles: ["trait data"],
								failureMessages: [
									[
										"expect(received).toMatchSnapshot()",
										"",
										"- Snapshot  - 1",
										"+ Received  + 1",
										"",
										'-   "health": 100,',
										'+   "health": 150,',
										"",
										'[string "ReplicatedStorage.traits.spec"]:41',
									].join("\n"),
								],
								fullName: "trait data Apex matches snapshot",
								status: "failed",
								title: "Apex matches snapshot",
							}),
						],
					},
				],
			});

			const output = formatAgent(result, {
				maxFailures: 10,
				rootDir: "/project",
				sourceMapper: fromPartial({
					mapFailureWithLocations: () => {
						return {
							locations: [
								{
									luauLine: 41,
									luauPath: "out/traits.spec.luau",
									tsLine: 29,
									tsPath: "src/traits.spec.ts",
								},
							],
							message: [
								"expect(received).toMatchSnapshot()",
								"",
								"- Snapshot - 1",
								"+ Received + 1",
								"",
								'- "health": 100,',
								'+ "health": 150,',
								"",
								"src/traits.spec.ts:29",
							].join("\n"),
						};
					},
					resolveDisplayPath: (testFilePath: string) => testFilePath,
					resolveTestFilePath: () => {},
				}),
			});

			expect(output).toContain(
				" FAIL src/traits.spec.ts:29 > trait data > Apex matches snapshot",
			);
			expect(output.match(/src\/traits\.spec\.ts:29/g)!).toHaveLength(1);
		});

		it("should surface timeout error message", ({ expect }) => {
			expect.assertions(1);

			const timeoutMessage = [
				'thrown: "Exceeded timeout of 5000 ms for a test.',
				'Use jest.setTimeout(newTimeout) to increase the timeout value, if this is a long-running test."',
			].join("\n");

			const failedTest = createTestCase({
				failureMessages: [timeoutMessage],
				status: "failed",
				title: "should respond within 5s",
			});

			const result = failingFileResult("/project/src/api.spec.ts", [failedTest]);

			const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

			expect(output).toContain('thrown: "Exceeded timeout of 5000 ms for a test.');
		});

		it("should respect maxFailures limit", ({ expect }) => {
			expect.assertions(2);

			const failures = Array.from({ length: 5 }, (_, index) => {
				return createTestCase({
					failureMessages: [`Error ${index}`],
					status: "failed",
					title: `test ${index}`,
				});
			});

			const result = failingFileResult("/project/src/test.spec.ts", failures);

			const output = formatAgent(result, { maxFailures: 2, rootDir: "/project" });

			expect(output).toContain("... 3 more failures omitted\n\n Test Files");
			expect(output.match(/ FAIL /g)!).toHaveLength(2);
		});

		it("should show exec error message in failure details", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgent(EXEC_ERROR_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain(" FAIL ");
			expect(output).toContain("Require-by-string is not enabled");
		});

		it("should show hint for exec errors", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(LOADSTRING_ERROR_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("LoadStringEnabled");
		});
	});

	describe("formatAgent log hints", () => {
		it("should show output file hint on failure", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				outputFile: "/tmp/results.json",
				rootDir: "/project",
			});

			expect(output).toContain("View /tmp/results.json for full Jest output");
		});

		it("should show game output hint on failure", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, {
				gameOutput: "/tmp/game.json",
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("View /tmp/game.json for Roblox game logs");
		});

		it("should show both hints when both configured", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgent(FAILING_RESULT, {
				gameOutput: "/tmp/game.json",
				maxFailures: 10,
				outputFile: "/tmp/results.json",
				rootDir: "/project",
			});

			expect(output).toContain("View /tmp/results.json for full Jest output");
			expect(output).toContain("View /tmp/game.json for Roblox game logs");
		});

		it("should not show hints on passing results", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(PASSING_RESULT, {
				maxFailures: 10,
				outputFile: "/tmp/results.json",
				rootDir: "/project",
			});

			expect(output).not.toContain("View");
		});

		it("should not show hints when no paths configured", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).not.toContain("View");
		});

		it("should show hints without size when size is undefined", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgent(FAILING_RESULT, {
				gameOutput: "/tmp/game.json",
				maxFailures: 10,
				outputFile: "/tmp/results.json",
				rootDir: "/project",
			});

			expect(output).toContain("View /tmp/results.json for full Jest output\n");
			expect(output).toContain("View /tmp/game.json for Roblox game logs\n");
		});
	});

	describe("formatAgent source mapping", () => {
		it("should show Luau location for Luau-only mapped location", ({ expect }) => {
			expect.assertions(1);

			const failedTest = createTestCase({
				failureMessages: ["Expected: 1\nReceived: 2"],
				status: "failed",
				title: "should work",
			});

			const result = failingFileResult("lib/test.spec.luau", [failedTest]);

			const output = formatAgent(result, {
				maxFailures: 10,
				rootDir: "/project",
				sourceMapper: fromPartial({
					mapFailureWithLocations: () => {
						return {
							locations: [{ luauLine: 5, luauPath: "lib/test.spec.luau" }],
							message: "lib/test.spec.luau:5",
						};
					},
					resolveDisplayPath: (testFilePath: string) => testFilePath,
					resolveTestFilePath: () => {},
				}),
			});

			expect(output).toContain(" FAIL lib/test.spec.luau:5 > TestSuite > should work");
		});

		it("should resolve DataModel testFilePath to filesystem path", ({ expect }) => {
			expect.assertions(2);

			const failedTest = createTestCase({
				failureMessages: ["Error: Expected 1 to equal 2"],
				status: "failed",
				title: "should compute correctly",
			});

			const result = failingFileResult("ReplicatedStorage/client/example/test.spec", [
				failedTest,
			]);

			const output = formatAgent(result, {
				maxFailures: 10,
				rootDir: "/project",
				sourceMapper: fromPartial({
					mapFailureWithLocations: (message: string) => ({ locations: [], message }),
					resolveDisplayPath: () => "src/client/example/test.spec.ts",
					resolveTestFilePath: () => "src/client/example/test.spec.ts",
				}),
			});

			expect(output).toContain("src/client/example/test.spec.ts");
			expect(output).not.toContain("ReplicatedStorage");
		});
	});

	describe("formatAgent edge cases", () => {
		it("should show FAIL without ancestors when ancestorTitles is empty", ({ expect }) => {
			expect.assertions(1);

			const failedTest = createTestCase({
				ancestorTitles: [],
				failureMessages: ["Error"],
				status: "failed",
				title: "should work",
			});

			const result = failingFileResult("/project/src/test.spec.ts", [failedTest]);

			const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

			expect(output).toContain(" FAIL src/test.spec.ts > should work");
		});

		it("should preserve path when it does not start with rootDir", ({ expect }) => {
			expect.assertions(1);

			const failedTest = createTestCase({
				failureMessages: ["Error"],
				status: "failed",
				title: "should work",
			});

			const result = failingFileResult("other/path/test.spec.ts", [failedTest]);

			const output = formatAgent(result, { maxFailures: 10, rootDir: "/project" });

			expect(output).toContain("other/path/test.spec.ts");
		});

		it("should make absolute source-mapped paths relative", ({ expect }) => {
			expect.assertions(2);

			const failedTest = createTestCase({
				failureMessages: ["Error"],
				status: "failed",
				title: "should work",
			});

			const result = failingFileResult("ReplicatedStorage/test", [failedTest]);

			const output = formatAgent(result, {
				maxFailures: 10,
				rootDir: "D:\\roblox\\project",
				sourceMapper: fromPartial({
					mapFailureWithLocations: (message: string) => ({ locations: [], message }),
					resolveDisplayPath: () => "D:/roblox/project/src/test.spec.ts",
					resolveTestFilePath: () => "D:/roblox/project/src/test.spec.ts",
				}),
			});

			expect(output).toContain("src/test.spec.ts");
			expect(output).not.toContain("D:/roblox");
		});

		it("should make paths relative when both use forward slashes", ({ expect }) => {
			expect.assertions(2);

			const failedTest = createTestCase({
				failureMessages: ["Error"],
				status: "failed",
				title: "should work",
			});

			const result = failingFileResult("ReplicatedStorage/test", [failedTest]);

			const output = formatAgent(result, {
				maxFailures: 10,
				rootDir: "D:/roblox/project",
				sourceMapper: fromPartial({
					mapFailureWithLocations: (message: string) => ({ locations: [], message }),
					resolveDisplayPath: () => "D:/roblox/project/src/test.spec.ts",
					resolveTestFilePath: () => "D:/roblox/project/src/test.spec.ts",
				}),
			});

			expect(output).toContain("src/test.spec.ts");
			expect(output).not.toContain("D:/roblox");
		});
	});

	describe("formatAgent loadstring hint", () => {
		it("should show hint when loadstring is not available", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgent(LOADSTRING_ERROR_RESULT, {
				maxFailures: 10,
				rootDir: "/project",
			});

			expect(output).toContain("loadstring() is not available");
			expect(output).toContain("LoadStringEnabled");
		});
	});

	describe("formatAgent snapshots", () => {
		const baseOptions = {
			maxFailures: 10,
			rootDir: "/project",
		} satisfies AgentOptions;

		it("should format passing results", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(PASSING_RESULT, baseOptions);

			expect(output).toMatchInlineSnapshot(`
			" Test Files  1 passed (1)
			      Tests  3 passed (3)"
		`);
		});

		it("should format failing results", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(FAILING_RESULT, baseOptions);

			expect(output).toMatchInlineSnapshot(`
			" ❯ src/player.spec.ts (3 tests | 2 failed)
			   × should have health 5ms
			   × should be alive 3ms

			⎯⎯⎯ Failed Tests 2 ⎯⎯⎯

			 FAIL src/player.spec.ts > Player > should have health
			Expected: 100
			Received: 0

			 FAIL src/player.spec.ts > Player > should be alive
			Expected: true
			Received: false

			 Test Files  1 failed (1)
			      Tests  2 failed | 1 passed (3)"
		`);
		});

		it("should format mixed results", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(MIXED_RESULT, baseOptions);

			expect(output).toMatchInlineSnapshot(`
			" ❯ src/game.spec.ts (4 tests | 1 failed)
			   × should end 8ms

			⎯⎯⎯ Failed Tests 1 ⎯⎯⎯

			 FAIL src/game.spec.ts > Game > should end
			Expected: "ended"
			Received: "running"

			 Test Files  1 failed | 1 passed (2)
			      Tests  1 failed | 4 passed | 1 skipped (6)"
		`);
		});

		it("should format exec-error-only result", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(EXEC_ERROR_RESULT, baseOptions);

			expect(output).toMatchInlineSnapshot(`
			" ❯ shared/react/features/windows/__tests__/unit-menu-app.test (suite failed to run)

			⎯⎯⎯ Failed Tests 1 ⎯⎯⎯

			 FAIL shared/react/features/windows/__tests__/unit-menu-app.test
			Require-by-string is not enabled for use inside Jest at this time.

			 Test Files  1 failed (1)
			      Tests   (0)"
		`);
		});

		it("should format a timed-out result apart from a suite that threw", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(TIMED_OUT_RESULT, baseOptions);

			expect(output).toMatchInlineSnapshot(`
			" ❯ shared/react/features/windows/__tests__/unit-menu-app.test (suite timed out)

			⎯⎯⎯ Failed Tests 1 ⎯⎯⎯

			 TIMEOUT shared/react/features/windows/__tests__/unit-menu-app.test
			Timed out after 60s, aborting tests. Raise test.projectTimeout. Last test seen: "wedge wedges without yielding" in ReplicatedStorage/PkgShared/wedge.spec (running for 52.3s)

			 Test Files  1 failed (1)
			      Tests   (0)"
		`);
		});

		it("should format mixed passing + exec-error result", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgent(MIXED_WITH_EXEC_ERROR_RESULT, baseOptions);

			expect(output).toMatchInlineSnapshot(`
			" ❯ src/broken.spec.ts (suite failed to run)

			⎯⎯⎯ Failed Tests 1 ⎯⎯⎯

			 FAIL src/broken.spec.ts
			Require-by-string is not enabled for use inside Jest at this time.

			 Test Files  1 failed | 1 passed (2)
			      Tests  3 passed (3)"
		`);
		});
	});

	describe("formatAgent complete report contracts", () => {
		it("should preserve representative failure reports exactly", ({ expect }) => {
			expect.assertions(1);

			const options = {
				gameOutput: "game.log",
				maxFailures: 10,
				outputFile: "results.json",
				rootDir: "/project",
				typeErrorCount: 2,
			} satisfies AgentOptions;
			const outputs = [
				formatAgent(FAILING_RESULT, options),
				formatAgent(SNAPSHOT_FAILING_RESULT, options),
				formatAgent(MIXED_WITH_EXEC_ERROR_RESULT, options),
				formatAgent(LOADSTRING_ERROR_RESULT, options),
			];

			expect(outputs).toMatchSnapshot();
		});
	});

	describe(formatAgentMultiProject, () => {
		const baseOptions = { maxFailures: 10, rootDir: "/project" } satisfies AgentOptions;

		it("should group passing projects with headers and combined summary", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgentMultiProject(
				[
					{ displayName: "core", result: PASSING_RESULT },
					{ displayName: "utils", result: PASSING_RESULT },
				],
				baseOptions,
			);

			expect(output).toMatchInlineSnapshot(`
			"▶ core  1 passed (3 tests)
			▶ utils  1 passed (3 tests)
			 Test Files  2 passed (2)
			      Tests  6 passed (6)"
		`);
		});

		it("should report how far a bailed run got", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgentMultiProject(
				[{ displayName: "core", result: PASSING_RESULT }],
				{
					...baseOptions,
					bail: { notRun: 3, ran: 1 },
				},
			);

			expect(output).toContain("Bailed  after 1 package, 3 not run");
		});

		it("should report how many test files a Partial Run selected", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgentMultiProject(
				[{ displayName: "core", result: PASSING_RESULT }],
				{
					...baseOptions,
					affected: {
						affected: 1,
						cause: { files: ["src/leaf.luau"], kind: "related" },
						total: 3,
					},
				},
			);

			expect(output).toContain("   Affected  1 of 3 test files (related to src/leaf.luau)");
		});

		it("should leave the bail line out of a run that did not bail", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgentMultiProject(
				[{ displayName: "core", result: PASSING_RESULT }],
				baseOptions,
			);

			expect(output).not.toContain("Bailed");
		});

		it("should show failure details across projects", ({ expect }) => {
			expect.assertions(5);

			const output = formatAgentMultiProject(
				[
					{ displayName: "core", result: PASSING_RESULT },
					{ displayName: "auth", result: FAILING_RESULT },
				],
				baseOptions,
			);

			expect(output).toContain("▶ core  1 passed (3 tests)");
			expect(output).toContain("▶ auth  1 failed (3 tests)");
			expect(output).toContain("Failed Tests 2");
			expect(output).toContain("1 failed | 1 passed (2)");
			expect(output).toMatchSnapshot();
		});

		it("should show exec errors from multiple projects", ({ expect }) => {
			expect.assertions(4);

			const output = formatAgentMultiProject(
				[
					{ displayName: "core", result: PASSING_RESULT },
					{ displayName: "broken", result: EXEC_ERROR_RESULT },
				],
				baseOptions,
			);

			expect(output).toContain("▶ broken  1 failed (0 tests)");
			expect(output).toContain("Failed Tests 1");
			expect(output).toContain("suite failed to run");
			expect(output).toMatchSnapshot();
		});

		it("should show skipped files in project header and summary", ({ expect }) => {
			expect.assertions(4);

			const output = formatAgentMultiProject(
				[
					{ displayName: "core", result: PASSING_RESULT },
					{ displayName: "utils", result: SKIPPED_RESULT },
				],
				baseOptions,
			);

			expect(output).toContain("▶ utils  1 passed | 2 skipped (12 tests)");
			expect(output).toContain("2 passed | 2 skipped (4)");
			expect(output).toContain("8 passed | 7 skipped (15)");
			expect(output).toMatchSnapshot();
		});

		it("should show hints in multi-project output", ({ expect }) => {
			expect.assertions(3);

			const output = formatAgentMultiProject(
				[
					{ displayName: "core", result: PASSING_RESULT },
					{ displayName: "auth", result: FAILING_RESULT },
				],
				{ ...baseOptions, gameOutput: "game.log", outputFile: "results.json" },
			);

			expect(output).toContain("View results.json for full Jest output");
			expect(output).toContain("View game.log for Roblox game logs");
			expect(output).toMatchSnapshot();
		});

		it("should omit passed count when no tests pass", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgentMultiProject(
				[
					{ displayName: "a", result: EXEC_ERROR_RESULT },
					{ displayName: "b", result: EXEC_ERROR_RESULT },
				],
				baseOptions,
			);

			expect(output).toContain("Tests   (0)");
			expect(output).not.toMatch(/\d+ passed/);
		});

		it("should append Type Errors line when typeErrorCount is provided", ({ expect }) => {
			expect.assertions(1);

			const output = formatAgentMultiProject(
				[{ displayName: "core", result: PASSING_RESULT }],
				{
					...baseOptions,
					typeErrorCount: 3,
				},
			);

			expect(output).toContain("Type Errors  3 failed");
		});

		it("should format the complete multi-project report contract exactly", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgentMultiProject(
				[
					{ displayName: "core", result: PASSING_RESULT },
					{ displayName: "auth", result: FAILING_RESULT },
					{ displayName: "broken", result: EXEC_ERROR_RESULT },
					{ displayName: "utils", result: SKIPPED_RESULT },
				],
				{
					bail: { notRun: 2, ran: 4 },
					gameOutput: "game.log",
					maxFailures: 10,
					outputFile: "results.json",
					rootDir: "/project",
					typeErrorCount: 1,
				},
			);

			expect(output).toContain("Failed Tests 3");
			expect(output).toMatchSnapshot();
		});
	});

	describe("agent package-relative failure detail", () => {
		const packageResult = {
			...EXEC_ERROR_RESULT,
			numFailedTests: 1,
			numTotalTests: 1,
			testResults: [
				{
					numFailingTests: 1,
					numPassingTests: 0,
					numPendingTests: 0,
					testFilePath: "/ws/packages/a/src/fail.spec.luau",
					testResults: [
						createTestCase({
							ancestorTitles: [],
							failureMessages: ["Expected: 2\nReceived: 1"],
							status: "failed",
							title: "fails",
						}),
					],
				},
				{
					...EXEC_ERROR_RESULT.testResults[0]!,
					testFilePath: "/ws/packages/a/src/broken.spec.luau",
				},
			],
		} satisfies JestResult;

		it("should show file lines against the run root and failures against the package root", ({
			expect,
		}) => {
			expect.assertions(4);

			const output = formatAgentMultiProject(
				[{ displayName: "a", result: packageResult, rootDir: "/ws/packages/a" }],
				{ maxFailures: 10, rootDir: "/ws" },
			);

			expect(output).toContain(" ❯ packages/a/src/fail.spec.luau (1 test | 1 failed)");
			expect(output).toContain(" ❯ packages/a/src/broken.spec.luau (suite");
			expect(output).toContain(" FAIL src/fail.spec.luau > fails");
			expect(output).toContain(" FAIL src/broken.spec.luau\n");
		});
	});

	describe("formatAgent single and multi-project agreement", () => {
		function locatedFailures(count: number): JestResult {
			return failingFileResult(
				"/project/src/test.spec.ts",
				Array.from({ length: count }, (_, index) => {
					return createTestCase({
						failureMessages: [`Error ${index} at src/test.spec.ts:3`],
						status: "failed",
						title: `test ${index}`,
					});
				}),
			);
		}

		it("should count suites that threw toward the snippet level in a single project", ({
			expect,
		}) => {
			expect.assertions(2);

			const failing = locatedFailures(5);
			const result = {
				...failing,
				testResults: [...failing.testResults, ...EXEC_ERROR_RESULT.testResults],
			} satisfies JestResult;
			const options = {
				getSourceSnippet: () => {
					return { failureLine: 3, lines: [{ content: "boom()", num: 3 }] };
				},
				maxFailures: 10,
				rootDir: "/project",
			} satisfies AgentOptions;

			expect(formatAgent(result, options)).toContain("Failed Tests 6");
			expect(formatAgent(result, options)).not.toContain("> 3| boom()");
		});

		it("should cap maxFailures across the run, not per project", ({ expect }) => {
			expect.assertions(2);

			const output = formatAgentMultiProject(
				[
					{ displayName: "core", result: locatedFailures(2) },
					{ displayName: "auth", result: locatedFailures(2) },
				],
				{ maxFailures: 3, rootDir: "/project" },
			);

			expect(output.match(/^ FAIL /gm)!).toHaveLength(3);
			expect(output).toContain("... 1 more failures omitted");
		});
	});
});
