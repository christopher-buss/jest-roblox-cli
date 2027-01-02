import { fromPartial } from "@total-typescript/shoehorn";

import { type } from "arktype";
import { describe, it } from "vitest";

import type { ProjectJob } from "../interface.ts";
import { buildBatchRequest, readBatchResults } from "./batch.ts";

const MARK = "@@jest-roblox-envelope@@";
const PREFIX = "@@progress-with-nonce@@";

const JEST_OUTPUT = '{"success":true}';

const requestSchema = type({
	jobs: type({ id: "string", args: "string[]", harness: "string" }).array(),
});

function job(): ProjectJob {
	return fromPartial<ProjectJob>({
		argv: { testMatch: [] },
		displayName: "client",
		runtimeTestPaths: ["folder/file.spec"],
	});
}

function print(message: string): object {
	return { kind: "print", message, time: 0 };
}

function envelopeLine(entries: Array<object>): object {
	return print(MARK + JSON.stringify({ entries }));
}

function batch(...summaries: Array<object | undefined>): string {
	return JSON.stringify({
		results: summaries.map((summary, index) => {
			return summary === undefined
				? { id: index.toString(), code: 101, error: "panicked" }
				: { id: index.toString(), code: 0, summary, wallSeconds: 0 };
		}),
	});
}

function read(stdout: string, jobCount = 1): ReturnType<typeof readBatchResults> {
	return readBatchResults({
		output: { exitCode: 0, stderr: "", stdout },
		preparedJobs: Array.from({ length: jobCount }, () => {
			return { job: job(), progressPrefix: PREFIX };
		}),
		version: "0.30.0",
	});
}

describe("batch", () => {
	describe(buildBatchRequest, () => {
		it("should give each job the fixed run flags, the place, and its wall timeout", ({
			expect,
		}) => {
			expect.assertions(1);

			const request = requestSchema.assert(
				JSON.parse(
					buildBatchRequest({
						jobs: [
							job(),
							{ ...job(), argv: { runnerTimeoutMs: 2_500, testMatch: [] } },
						],
						placeFile: "/p/game.rbxl",
						workers: 2,
					}).input,
				),
			);

			expect(request.jobs.map(({ id, args }) => ({ id, args }))).toStrictEqual(
				[
					{ id: "0", timeout: "60" },
					{ id: "1", timeout: "2.5" },
				].map(({ id, timeout }) => {
					return {
						id,
						args: [
							"--harness",
							"JestRoblox.luau",
							"--snapshot",
							"/p/game.rbxl",
							"--host-clock",
							"--run-context",
							"server",
							"--mode",
							"play",
							"--identity",
							"4",
							"--unemulated",
							"error",
							"--seconds",
							"3600",
							"--max-script-timeouts",
							"1",
							"--max-wall-seconds",
							timeout,
						],
					};
				}),
			);
		});

		it("should print the envelope with its mark, then end the run", ({ expect }) => {
			expect.assertions(1);

			const request = requestSchema.assert(
				JSON.parse(
					buildBatchRequest({ jobs: [job()], placeFile: "game.rbxl", workers: 2 }).input,
				),
			);
			const { harness } = request.jobs[0]!;

			expect(harness).toMatch(
				/^local function runTests\(\.\.\.\)\n[\s\S]+\nend\n\nreturn function\(Context\)\n\tprint\("@@jest-roblox-envelope@@" \.\. \(runTests\(Context\.HostElapsedSeconds\)\)\)\n\tprint\("@done"\)\nend\n$/,
			);
		});

		it("should give each harness the argv of its job", ({ expect }) => {
			expect.assertions(5);

			const { input, preparedJobs } = buildBatchRequest({
				jobs: [job(), { ...job(), argv: { runnerTimeoutMs: 5_000, testMatch: [] } }],
				placeFile: "game.rbxl",
				workers: 2,
			});
			const request = requestSchema.assert(JSON.parse(input));
			const [first, second] = preparedJobs;
			const { harness } = request.jobs[1]!;

			expect(first!.progressPrefix).toMatch(/^@@jest-roblox-test-progress@@.+:$/u);
			expect(second!.progressPrefix).not.toBe(first!.progressPrefix);
			expect(harness).toContain(`"runnerTestProgress":"${second!.progressPrefix}"`);
			expect(harness).toContain('"runnerJobIndex":1');
			expect(harness).toContain('"runnerTimeoutMs":5000');
		});

		it("should name a workspace job's package, project and progress prefix in its harness", ({
			expect,
		}) => {
			expect.assertions(2);

			const { input, preparedJobs } = buildBatchRequest({
				jobs: [job(), { ...job(), displayName: "core", pkg: "@scope/core" }],
				placeFile: "game.rbxl",
				workers: 2,
			});
			const [project, workspace] = requestSchema.assert(JSON.parse(input)).jobs;

			expect(project!.harness).not.toContain('"pkg"');
			expect(
				[
					'"pkg":"@scope/core"',
					'"project":"core"',
					'"runnerJobIndex":1',
					`"runnerTestProgress":"${preparedJobs[1]!.progressPrefix}"`,
				].filter((part) => !workspace!.harness.includes(part)),
			).toStrictEqual([]);
		});
	});

	describe(readBatchResults, () => {
		it("should read a workspace job's entry and its runner timeout", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				output: [
					envelopeLine([
						{
							elapsedMs: 4,
							gameOutput: "[]",
							jestOutput: '{"err":"abandoned","success":false}',
							jobIndex: 0,
							pkg: "@scope/core",
							project: "core",
							timedOut: true,
						},
					]),
				],
				status: "ok",
			});

			expect(read(stdout)[0]).toMatchObject({
				entry: { gameOutput: "[]", jestOutput: expect.stringContaining("Timed out") },
			});
		});

		it("should carry a completed job's file intervals through to its raw result", ({
			expect,
		}) => {
			expect.assertions(1);

			const stdout = batch({
				output: [
					print(PREFIX + JSON.stringify(["file-start", "folder/file.spec", 10])),
					print(PREFIX + JSON.stringify(["file-end", 10.25])),
					envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }]),
				],
				status: "ok",
			});

			expect(read(stdout)[0]!.timing).toStrictEqual({
				fileIntervals: [{ endMs: 10250, startMs: 10000 }],
			});
		});

		it("should mark unfinished files when the runner exhausts its budget", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				output: [
					envelopeLine([
						{
							jestOutput:
								'{"success":false,"err":"Timed out after 5s. No test was seen: the run was abandoned before Jest started","runner":{"abandon":"timeout","code":"timeout"}}',
							jobIndex: 0,
							timedOut: true,
						},
					]),
				],
				status: "ok",
			});

			expect(JSON.parse(read(stdout)[0]!.entry.jestOutput)).toMatchObject({
				value: {
					testResults: [
						{
							failureMessage:
								"Timed out before folder/file.spec started\n" +
								"Timed out after 5s. No test was seen: the run was abandoned before Jest started",
							testFilePath: "folder/file.spec",
							timedOut: true,
						},
					],
				},
			});
		});

		it("should return host times from a completed job without gaps", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				output: [
					print(`${PREFIX}["file-start","math.spec",8]`),
					print(`${PREFIX}["file-end",8.25]`),
					envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }]),
				],
				status: "ok",
			});

			expect(read(stdout)[0]!.hostTime).toStrictEqual({
				attributed: [{ file: "math.spec", gaps: {}, hostMs: 250 }],
			});
		});

		it.for([
			{ script_timeouts: 1, status: "error" },
			{ script_timeouts: 0, status: "yielded" },
		])(
			"should use a completed envelope when the summary reports $status",
			(summary, { expect }) => {
				expect.assertions(1);

				const stdout = batch({
					...summary,
					output: [envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }])],
				});

				expect(read(stdout)[0]!.entry).toStrictEqual({ jestOutput: JEST_OUTPUT });
			},
		);

		it("should record a timed-out file's host time through the last boundary", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				output: [
					print(PREFIX + JSON.stringify(["file-start", "folder/file.spec", 10])),
					print(PREFIX + JSON.stringify(["test-start", "stuck", 1, 10.25])),
				],
				script_timeouts: 1,
				status: "error",
			});

			expect(read(stdout)[0]!.hostTime).toStrictEqual({
				attributed: [{ file: "folder/file.spec", gaps: {}, hostMs: 250 }],
			});
		});

		it.for([124, 126])("should report a timeout after job exit %i", (code, { expect }) => {
			expect.assertions(1);

			const stdout = JSON.stringify({ results: [{ id: "0", code }] });
			const [raw] = readBatchResults({
				output: { exitCode: 0, stderr: "", stdout },
				preparedJobs: [{ job: job(), progressPrefix: PREFIX }],
				version: "0.30.0",
			});

			expect(JSON.parse(raw!.entry.jestOutput)).toMatchObject({
				value: {
					success: false,
					testResults: [{ testFilePath: "folder/file.spec", timedOut: true }],
				},
			});
		});

		it.for([
			{
				code: 1,
				message: "Timed out before folder/file.spec started",
				summary: { output: [], script_timeouts: 1, status: "error" },
			},
			{
				code: 0,
				message:
					"Did not finish in the run's simulated time before folder/file.spec started",
				summary: { output: [], script_timeouts: 0, status: "yielded" },
			},
		])(
			"should report unfinished files with no envelope after exit $code",
			({ code, message, summary }, { expect }) => {
				expect.assertions(1);

				const stdout = JSON.stringify({ results: [{ id: "0", code, summary }] });

				expect(JSON.parse(read(stdout)[0]!.entry.jestOutput)).toMatchObject({
					value: { testResults: [{ failureMessage: message, timedOut: true }] },
				});
			},
		);

		it("should reject a gap count mismatch after a job times out", ({ expect }) => {
			expect.assertions(1);

			const summary = {
				output: [],
				status: "error",
				unemulated: [{ count: 1, member: "Stats.GetTotalMemoryUsageMb" }],
			};
			const stdout = JSON.stringify({ results: [{ id: "0", code: 126, summary }] });

			expect(() => read(stdout)).toThrow("r-engine job 0 gap counts do not match");
		});

		it("should read the final envelope from a timed-out job", ({ expect }) => {
			expect.assertions(1);

			const stdout = JSON.stringify({
				results: [
					{
						id: "0",
						code: 124,
						summary: {
							output: [
								envelopeLine([
									{
										gameOutput: "[]",
										jestOutput: '{"err":"abandoned","success":false}',
										jobIndex: 0,
									},
								]),
							],
							status: "error",
						},
					},
				],
			});

			expect(read(stdout)[0]!.entry.gameOutput).toBe("[]");
		});

		it("should read the envelope entry and the ordered gaps of each job", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				output: [
					print("hello"),
					{ kind: "missing", message: "Stats.GetTotalMemoryUsageMb is not emulated" },
					print(`${PREFIX}["file-start","math.spec"]`),
					{ kind: "missing", message: "Stats.GetTotalMemoryUsageMb is not emulated" },
					envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }]),
				],
				status: "ok",
				unemulated: [{ count: 2, member: "Stats.GetTotalMemoryUsageMb" }],
			});

			expect(read(stdout)).toStrictEqual([
				{
					blockedNotice:
						"r-engine 0.30.0 does not emulate these members. Update r-engine, or report them at https://github.com/Anime-Vanguards/r-engine/issues/new/choose.",
					entry: { jestOutput: JEST_OUTPUT },
					gaps: {
						attributed: [
							{ file: "math.spec", gaps: { "Stats.GetTotalMemoryUsageMb": 1 } },
						],
						unattributed: { "Stats.GetTotalMemoryUsageMb": 1 },
					},
					jobIndex: 0,
				},
			]);
		});

		it.for([
			{ unemulated: [{ count: 1, member: "BasePart.GetTouchingParts" }] },
			{ unemulated: [{ count: 2, member: "Stats.GetTotalMemoryUsageMb" }] },
			{ unemulated: [] },
		])(
			"should reject gap counts that differ from the summary (%j)",
			({ unemulated }, { expect }) => {
				expect.assertions(1);

				const stdout = batch({
					output: [
						{ kind: "missing", message: "Stats.GetTotalMemoryUsageMb is not emulated" },
						envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }]),
					],
					status: "ok",
					unemulated,
				});

				expect(() => read(stdout)).toThrow("r-engine job 0 gap counts do not match");
			},
		);

		it("should leave every gap unattributed when the job printed no file windows", ({
			expect,
		}) => {
			expect.assertions(1);

			const stdout = batch({
				output: [
					{ kind: "missing", message: "Stats.GetTotalMemoryUsageMb is not emulated" },
					{ kind: "missing", message: "BasePart.GetTouchingParts is not emulated" },
					envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }]),
				],
				status: "ok",
				unemulated: [
					{ count: 1, member: "Stats.GetTotalMemoryUsageMb" },
					{ count: 1, member: "BasePart.GetTouchingParts" },
				],
			});

			expect(read(stdout)[0]!.gaps).toStrictEqual({
				attributed: [],
				unattributed: { "BasePart.GetTouchingParts": 1, "Stats.GetTotalMemoryUsageMb": 1 },
			});
		});

		it("should give a job with no unemulated member no gaps", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				output: [envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }])],
				status: "ok",
			});

			expect(read(stdout)[0]!.gaps).toBeUndefined();
		});

		it("should fail as infrastructure when a job has no summary", ({ expect }) => {
			expect.assertions(1);

			expect(() => read(batch(undefined))).toThrow(
				"r-engine gave job 0 no summary (exit 101): panicked",
			);
		});

		it("should give the exit code of a job that has no summary and no error", ({ expect }) => {
			expect.assertions(1);

			const stdout = JSON.stringify({ results: [{ id: "0", code: 125 }] });

			expect(() => read(stdout)).toThrow(/^r-engine gave job 0 no summary \(exit 125\): $/);
		});

		it("should fail as infrastructure when the batch has no result for a job", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				output: [envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }])],
				status: "ok",
			});

			expect(() => read(stdout, 2)).toThrow(/^r-engine gave job 1 no summary$/);
		});

		it("should fail as infrastructure when stdout is not JSON", ({ expect }) => {
			expect.assertions(1);

			expect(() => read("")).toThrow("r-engine printed no batch result (exit 0): ");
		});

		it("should fail as infrastructure when stdout is no batch result", ({ expect }) => {
			expect.assertions(1);

			expect(() => read("{}")).toThrow(
				/^r-engine printed no batch result \(exit 0\): results must be an array \(was missing\)$/,
			);
		});

		it("should name the exit code and stderr of a process that printed no batch", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				readBatchResults({
					output: { exitCode: 101, stderr: "thread 'main' panicked\n", stdout: "" },
					preparedJobs: [{ job: job(), progressPrefix: PREFIX }],
					version: "0.30.0",
				});
			}).toThrow(
				/^r-engine printed no batch result \(exit 101\): .+\nthread 'main' panicked$/,
			);
		});

		it("should name the status, failure and errors of a job with no envelope", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				failure: "harness failed",
				output: [
					print("hi"),
					{ kind: "error", message: "boom", time: 0 },
					{ kind: "error", message: "bang", time: 0 },
				],
				status: "error",
			});

			expect(() => read(stdout)).toThrow(
				/^r-engine ran job 0 to status error with no result envelope: harness failed\nboom\nbang$/,
			);
		});

		it("should read the envelope only from a print line", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({
				output: [
					{ kind: "error", message: `${MARK}not json`, time: 0 },
					envelopeLine([{ jestOutput: JEST_OUTPUT, jobIndex: 0 }]),
				],
				status: "ok",
			});

			expect(read(stdout)[0]!.entry).toStrictEqual({ jestOutput: JEST_OUTPUT });
		});

		it("should report a job with no envelope and no failure", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({ failure: null, output: [], status: "ok" });

			expect(() => read(stdout)).toThrow(/with no result envelope: $/);
		});

		it("should fail as infrastructure when the envelope has no entry", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({ output: [envelopeLine([])], status: "ok" });

			expect(() => read(stdout)).toThrow(
				/^r-engine job 0 returned an envelope with no entry$/,
			);
		});

		it("should pass a runner failure through for the result parser", ({ expect }) => {
			expect.assertions(1);

			const failure = JSON.stringify({ err: "Jest crashed", success: false });
			const stdout = batch({ output: [print(MARK + failure)], status: "ok" });

			expect(read(stdout)[0]!.entry).toStrictEqual({ jestOutput: failure });
		});

		it("should fail as infrastructure when the envelope cannot be read", ({ expect }) => {
			expect.assertions(1);

			const stdout = batch({ output: [print(`${MARK}not json`)], status: "ok" });

			expect(() => read(stdout)).toThrow(
				"r-engine job 0 returned an envelope that cannot be read: ",
			);
		});
	});
});
