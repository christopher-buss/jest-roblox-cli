import { fromPartial } from "@total-typescript/shoehorn";

import { type } from "arktype";
import { Buffer } from "node:buffer";
import { assert, it as baseIt, describe, type TestContext, vi } from "vitest";

import type { MockWebSocketServer } from "#test/helpers/unit/mock-web-socket-server.ts";
import {
	getLastCreatedServer,
	mockWebSocketServerFactory as webSocketServerFactory,
} from "#test/helpers/unit/mock-web-socket-server.ts";
import { MockWebSocket } from "#test/helpers/unit/mock-web-socket.ts";
import { projectJob } from "#test/helpers/unit/project-job.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import {
	type ConfiguredJobs,
	envelope,
	studioRequest,
	successResult,
	timed,
} from "#test/helpers/unit/studio-request.ts";
import { warmUp } from "#test/helpers/unit/warm-up.ts";
import type { ResolvedConfig } from "../../../config/resolved/resolved-config.ts";
import type { ConfiguredJob } from "../../../executor/executor-types.ts";
import type { RunProgress } from "../../../progress/run-progress.ts";
import {
	DEFAULT_STUDIO_PORT,
	STUDIO_PORT_ATTRIBUTE,
	STUDIO_PROTOCOL_VERSION,
} from "../../../protocol/backends/studio.ts";
import { StudioBackend } from "./studio.ts";

const RUN_TIMEOUT = 300_000;

const pluginRequest = type({
	action: "string",
	configs: "unknown[]",
	protocolVersion: "number",
	requestId: "string",
});

function connectPlugin({
	hello = {},
	socket = new MockWebSocket(),
	wss,
}: {
	readonly hello?: Record<string, unknown>;
	readonly socket?: MockWebSocket;
	readonly wss: MockWebSocketServer;
}): MockWebSocket {
	wss.emit("connection", socket);
	socket.emit(
		"message",
		Buffer.from(
			JSON.stringify({
				pluginName: "JestRobloxRunner",
				pluginVersion: "9.9.9",
				protocolVersion: STUDIO_PROTOCOL_VERSION,
				type: "hello",
				...hello,
			}),
		),
	);
	return socket;
}

function useSelectionTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function useClockTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function job(displayName: string, overrides: Partial<ResolvedConfig> = {}): ConfiguredJob {
	return projectJob({
		config: {
			...createResolvedConfig(),
			backend: "studio",
			placeFile: "./test.rbxl",
			...overrides,
		},
		displayColor: `${displayName}-color`,
		displayName,
		testFiles: [`${displayName}/test.spec.ts`],
	});
}

function wsJob(packageName: string, displayName: string): ConfiguredJob {
	return { ...job(displayName), pkg: packageName };
}

const singleJobOptions = studioRequest({ jobs: [job("")] });

interface ReplyOptions {
	entries?: Array<{ elapsedMs?: number; gameOutput?: string; jestOutput: string }>;
	gameOutput?: string;
	rawJestOutput?: string;
}

const vmRequestSchema = type({
	"requestId": "string",
	"runBudgetMs?": "number",
	"vmParallel?": "number",
});

async function captureVmRequestAsync(jobCount: number, vmParallel: "auto" | number | undefined) {
	const backend = new StudioBackend({
		port: 0,
		webSocketServerFactory,
	});
	const [first, ...rest] = Array.from({ length: jobCount }, (_unused, index) => {
		return job(`job-${String(index)}`);
	});
	const jobs: ConfiguredJobs["jobs"] = [first!, ...rest];
	const promise = backend.runTestsAsync(studioRequest({ jobs, vmParallel }));

	const wss = getLastCreatedServer()!;
	const socket = new MockWebSocket();
	let captured: typeof vmRequestSchema.infer | undefined;

	socket.send.mockImplementation((data) => {
		captured = vmRequestSchema.assert(JSON.parse(data));
		queueMicrotask(() => {
			socket.emit(
				"message",
				Buffer.from(
					JSON.stringify({
						gameOutput: "[]",
						jestOutput: envelope(jobs.map(() => ({ jestOutput: successResult() }))),
						protocolVersion: STUDIO_PROTOCOL_VERSION,
						requestId: captured!.requestId,
						type: "results",
					}),
				),
			);
		});
	});

	connectPlugin({ socket, wss });
	const result = await promise;

	return { ...captured!, result };
}

const runRequestSchema = type({ action: "string", requestId: "string" });

async function startWithSocketAsync(onSend: (socket: MockWebSocket, data: string) => void) {
	const backend = new StudioBackend({
		port: 0,
		webSocketServerFactory,
	});
	const promise = backend.runTestsAsync(singleJobOptions);
	const socket = new MockWebSocket();
	socket.send.mockImplementation((data) => {
		queueMicrotask(() => {
			onSend(socket, data);
		});
	});
	connectPlugin({ socket, wss: getLastCreatedServer()! });
	return promise;
}

async function startWithReplyAsync(build: (requestId: string) => Record<string, unknown>) {
	return startWithSocketAsync((socket, data) => {
		const { requestId } = pluginRequest.assert(JSON.parse(data));
		socket.emit("message", Buffer.from(JSON.stringify(build(requestId))));
	});
}

function connectAndReply(wss: MockWebSocketServer, reply: ReplyOptions): MockWebSocket {
	const socket = new MockWebSocket();

	socket.send.mockImplementation((data) => {
		const message = runRequestSchema.assert(JSON.parse(data));
		if (message.action === "run_tests") {
			const jestOutput =
				reply.rawJestOutput ?? envelope(reply.entries ?? [{ jestOutput: successResult() }]);
			queueMicrotask(() => {
				socket.emit(
					"message",
					Buffer.from(
						JSON.stringify({
							gameOutput: reply.gameOutput ?? JSON.stringify([]),
							jestOutput,
							protocolVersion: STUDIO_PROTOCOL_VERSION,
							requestId: message.requestId,
							type: "results",
						}),
					),
				);
			});
		}
	});

	connectPlugin({ socket, wss });
	return socket;
}

const RUN_LIMIT = 10_000;
const BOOT_TIMEOUT = 1000;
const SETUP_LIMIT = 3 * BOOT_TIMEOUT + RUN_LIMIT;

function startTimedRun(options: { bootTimeout?: number | undefined } = {}) {
	const backend = new StudioBackend({
		bootTimeout: BOOT_TIMEOUT,
		port: 0,
		webSocketServerFactory,
		...options,
	});
	const settled = backend.runTestsAsync(timed(singleJobOptions, RUN_LIMIT)).catch((err) => err);
	const wss = getLastCreatedServer()!;
	const socket = new MockWebSocket();
	let requestId = "";
	socket.send.mockImplementation((data) => {
		({ requestId } = runRequestSchema.assert(JSON.parse(data)));
	});

	return {
		connectAsync: async () => {
			connectPlugin({ socket, wss });
			await vi.advanceTimersByTimeAsync(0);
		},
		reportReady: () => {
			const playServer = new MockWebSocket();
			wss.emit("connection", playServer);
			playServer.emit(
				"message",
				Buffer.from(JSON.stringify({ requestId, type: "pluginReady" })),
			);
		},
		sendResults: () => {
			socket.emit(
				"message",
				Buffer.from(
					JSON.stringify({
						gameOutput: "[]",
						jestOutput: envelope([{ jestOutput: successResult() }]),
						protocolVersion: STUDIO_PROTOCOL_VERSION,
						requestId,
						type: "results",
					}),
				),
			);
		},
		settled,
		wss,
	};
}

const it = baseIt.extend(
	"warm",
	{ auto: true, scope: "file" },
	warmUp(async () => {
		const backend = new StudioBackend({ port: 0, webSocketServerFactory });
		const promise = backend.runTestsAsync(singleJobOptions);
		connectAndReply(getLastCreatedServer()!, {});
		await promise;
		backend.closeAsync();
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		vi.useRealTimers();
	}),
);

describe("studio", () => {
	describe("protocol version handshake", () => {
		it("should include protocolVersion in the run_tests payload", async ({ expect }) => {
			expect.assertions(1);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(singleJobOptions);

			const wss = getLastCreatedServer()!;
			const socket = new MockWebSocket();
			let captured: typeof pluginRequest.infer | undefined;

			socket.send.mockImplementation((data) => {
				captured = pluginRequest.assert(JSON.parse(data));
				queueMicrotask(() => {
					socket.emit(
						"message",
						Buffer.from(
							JSON.stringify({
								gameOutput: "[]",
								jestOutput: envelope([
									{ elapsedMs: 1, jestOutput: successResult() },
								]),
								protocolVersion: STUDIO_PROTOCOL_VERSION,
								requestId: captured!.requestId,
								type: "results",
							}),
						),
					);
				});
			});

			connectPlugin({ socket, wss });
			await promise;

			expect(captured!.protocolVersion).toBeTypeOf("number");
		});

		it("should reject a response that omits the protocolVersion echo", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useSelectionTimers(onTestFinished);

			const promise = startWithReplyAsync((requestId) => {
				return {
					gameOutput: "[]",
					jestOutput: envelope([{ jestOutput: successResult() }]),
					requestId,
					type: "results",
				};
			});

			await expect(promise).rejects.toThrow(/invalid plugin message/i);
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should name the Studio backend when the runner defers jobs", async ({ expect }) => {
			expect.assertions(1);

			const promise = startWithReplyAsync((requestId) => {
				return {
					gameOutput: "[]",
					jestOutput: envelope([], { deferred: true }),
					protocolVersion: STUDIO_PROTOCOL_VERSION,
					requestId,
					type: "results",
				};
			});

			await expect(promise).rejects.toThrow(
				"Studio backend deferred 1 of 1 jobs: the runner's result budget filled before they ran",
			);
		});

		it("should reject an echo from a protocol older than the current one", async ({
			expect,
		}) => {
			expect.assertions(1);

			const promise = startWithReplyAsync((requestId) => {
				return {
					gameOutput: "[]",
					jestOutput: envelope([{ jestOutput: successResult() }]),
					protocolVersion: 2,
					requestId,
					type: "results",
				};
			});

			await expect(promise).rejects.toThrow(/invalid plugin message/i);
		});

		it("should name every connected plugin when none of them match", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(4);

			useSelectionTimers(onTestFinished);
			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const settled = backend.runTestsAsync(singleJobOptions).catch((err) => err);

			const wss = getLastCreatedServer()!;
			connectPlugin({
				hello: {
					pluginVersion: "0.3.18",
					protocolVersion: STUDIO_PROTOCOL_VERSION - 1,
				},
				socket: new MockWebSocket(),
				wss,
			});
			connectPlugin({
				hello: {
					pluginName: "OldRunner",
					pluginVersion: undefined,
					protocolVersion: STUDIO_PROTOCOL_VERSION - 2,
				},
				socket: new MockWebSocket(),
				wss,
			});
			await vi.runAllTimersAsync();

			const caught = await settled;
			assert(caught instanceof Error);

			expect(caught.message).toContain("No compatible jest-roblox Studio plugin");
			expect(caught.message).toContain(
				`JestRobloxRunner 0.3.18 (protocol v${STUDIO_PROTOCOL_VERSION - 1})`,
			);
			expect(caught.message).toContain(
				`OldRunner (protocol v${STUDIO_PROTOCOL_VERSION - 2}, version not reported)`,
			);
			expect(caught.message).toContain("remove the other copies");
		});

		it("should throw a clear upgrade error on version_mismatch response", async ({
			expect,
		}) => {
			expect.assertions(1);

			const promise = startWithReplyAsync((requestId) => {
				return {
					actualVersion: 1,
					expectedVersion: 2,
					requestId,
					type: "version_mismatch",
				};
			});

			await expect(promise).rejects.toThrowWithMessage(
				Error,
				"Studio plugin protocol version mismatch: plugin reported v1, CLI expected v2. " +
					"Update the jest-roblox Studio plugin to match this CLI version.",
			);
		});
	});

	describe(StudioBackend, () => {
		it("should send one envelope carrying a configs array with one entry per job", async ({
			expect,
		}) => {
			expect.assertions(3);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(
				studioRequest({
					jobs: [
						{
							...job("alpha", { testNamePattern: "alpha-pattern" }),
							runtimeInjectionPaths: ["ReplicatedStorage/alpha"],
						},
						job("beta", { testNamePattern: "beta-pattern" }),
					],
				}),
			);

			const configsRequest = type({
				configs: type({
					config: { "testNamePattern?": "string" },
					runtimeStubMounts: "string[]",
				}).array(),
				requestId: "string",
			});

			const wss = getLastCreatedServer()!;
			const socket = new MockWebSocket();
			let capturedConfig: typeof configsRequest.infer.configs | undefined;

			socket.send.mockImplementation((data) => {
				const message = configsRequest.assert(JSON.parse(data));
				capturedConfig = message.configs;
				queueMicrotask(() => {
					socket.emit(
						"message",
						Buffer.from(
							JSON.stringify({
								gameOutput: "[]",
								jestOutput: envelope([
									{ elapsedMs: 10, jestOutput: successResult() },
									{ elapsedMs: 20, jestOutput: successResult() },
								]),
								protocolVersion: STUDIO_PROTOCOL_VERSION,
								requestId: message.requestId,
								type: "results",
							}),
						),
					);
				});
			});

			connectPlugin({ socket, wss });

			await promise;

			expect(socket.send).toHaveBeenCalledExactlyOnceWith(
				expect.stringContaining('"action":"run_tests"'),
			);
			expect(capturedConfig!.map(({ config }) => config.testNamePattern)).toStrictEqual([
				"alpha-pattern",
				"beta-pattern",
			]);
			expect(capturedConfig!.map(({ runtimeStubMounts }) => runtimeStubMounts)).toStrictEqual(
				[["ReplicatedStorage/alpha"], []],
			);
		});

		describe("experimental vm-parallel", () => {
			it("should send the run budget the coordinator must finish inside", async ({
				expect,
			}) => {
				expect.assertions(1);

				const captured = await captureVmRequestAsync(2, 2);

				expect(captured.runBudgetMs).toBe(RUN_TIMEOUT);
			});

			it("should leave the run budget off a sequential run", async ({ expect }) => {
				expect.assertions(1);

				const captured = await captureVmRequestAsync(2, undefined);

				expect(captured.runBudgetMs).toBeUndefined();
			});

			it.for([
				{ expected: 2, jobCount: 2, requested: 2 },
				{ expected: 3, jobCount: 3, requested: "auto" as const },
				{ expected: 2, jobCount: 2, requested: 5 },
				{ expected: undefined, jobCount: 2, requested: 1 },
				{ expected: undefined, jobCount: 2, requested: undefined },
				{ expected: 4, jobCount: 6, requested: "auto" as const },
			])(
				"should send and report the number of VM hosts for $requested over $jobCount jobs",
				async ({ expected, jobCount, requested }, { expect }) => {
					expect.assertions(3);

					const captured = await captureVmRequestAsync(jobCount, requested);

					expect(captured.vmParallel).toBe(expected);
					expect(captured.result.timing.slots).toBe(expected ?? 1);
					expect(
						captured.result.rawResults.map(({ jobIndex }) => jobIndex),
					).toStrictEqual(Array.from({ length: jobCount }, (_unused, index) => index));
				},
			);
		});

		it("should send a workspace entries payload when jobs carry pkg", async ({ expect }) => {
			expect.assertions(4);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(
				studioRequest({
					jobs: [wsJob("@scope/a", "a"), wsJob("@scope/b", "b")],
				}),
			);

			const workspaceRequest = type({
				requestId: "string",
				workspace: {
					entries: type({ pkg: "string", project: "string" }).array(),
					resultBudgetBytes: "number",
				},
			});

			const wss = getLastCreatedServer()!;
			const socket = new MockWebSocket();
			let captured: typeof workspaceRequest.infer | undefined;

			socket.send.mockImplementation((data) => {
				captured = workspaceRequest.assert(JSON.parse(data));
				const { requestId } = captured;
				queueMicrotask(() => {
					socket.emit(
						"message",
						Buffer.from(
							JSON.stringify({
								gameOutput: "[]",
								jestOutput: envelope([
									{ jestOutput: successResult() },
									{ jestOutput: successResult() },
								]),
								protocolVersion: STUDIO_PROTOCOL_VERSION,
								requestId,
								type: "results",
							}),
						),
					);
				});
			});

			connectPlugin({ socket, wss });
			await promise;

			expect(captured!.workspace.entries).toHaveLength(2);
			expect(captured!.workspace.entries[0]!.pkg).toBe("@scope/a");
			expect(captured!.workspace.entries[1]!.project).toBe("b");
			expect(captured!.workspace.resultBudgetBytes).toBe(Number.MAX_SAFE_INTEGER);
		});

		it("should tell the workspace runner to stop on the first failing package under --bail", async ({
			expect,
		}) => {
			expect.assertions(1);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(
				studioRequest({ bail: true, jobs: [wsJob("@scope/a", "a")] }),
			);

			const socket = connectAndReply(getLastCreatedServer()!, {});
			await promise;

			const request = type({ workspace: { "bail?": "boolean" } }).assert(
				JSON.parse(socket.send.mock.calls[0]![0]),
			);

			expect(request.workspace.bail).toBeTrue();
		});

		it("should return rawResults in the same order as the submitted jobs", async ({
			expect,
		}) => {
			expect.assertions(2);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(
				studioRequest({ jobs: [job("alpha"), job("beta"), job("gamma")] }),
			);

			const wss = getLastCreatedServer()!;
			connectAndReply(wss, {
				entries: [
					{ gameOutput: "11", jestOutput: successResult() },
					{ gameOutput: "22", jestOutput: successResult() },
					{ gameOutput: "33", jestOutput: successResult() },
				],
			});

			const { rawResults } = await promise;

			expect(rawResults).toHaveLength(3);
			expect(rawResults.map((raw) => raw.entry.gameOutput)).toStrictEqual(["11", "22", "33"]);
		});

		it("should populate timing.executionMs on the BackendResult", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const now = vi.spyOn(Date, "now").mockReturnValueOnce(100).mockReturnValueOnce(145);
			onTestFinished(() => {
				now.mockRestore();
			});

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(singleJobOptions);

			const wss = getLastCreatedServer()!;
			connectAndReply(wss, {});

			const result = await promise;

			expect(result.timing.executionMs).toBe(45);
		});

		it("should close the tests progress stage after results arrive", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			useSelectionTimers(onTestFinished);

			const done = vi.fn<() => void>();
			const begin = vi.fn<RunProgress["begin"]>(() => done);
			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(
				studioRequest({
					...singleJobOptions,
					progress: fromPartial({ begin }),
				}),
			);
			connectAndReply(getLastCreatedServer()!, {});

			await promise;

			expect(begin).toHaveBeenCalledExactlyOnceWith("tests", "1 project");
			expect(done).toHaveBeenCalledExactlyOnceWith();
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should surface the fallback gameOutput on each rawResult", async ({ expect }) => {
			expect.assertions(1);

			const fallback = JSON.stringify([
				{ message: "fallback", messageType: 0, timestamp: 0 },
			]);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(singleJobOptions);

			const wss = getLastCreatedServer()!;
			connectAndReply(wss, { gameOutput: fallback });

			const { rawResults } = await promise;

			expect(rawResults[0]!.fallbackGameOutput).toBe(fallback);
		});

		it("should throw on connection timeout", async ({ expect, onTestFinished }) => {
			expect.assertions(1);

			useSelectionTimers(onTestFinished);
			const backend = new StudioBackend({ port: 0, webSocketServerFactory });

			const settled = backend.runTestsAsync(timed(singleJobOptions, 100)).catch((err) => err);
			await vi.runAllTimersAsync();
			const caught = await settled;

			assert(caught instanceof Error);

			expect(caught.message).toBe(
				`Timed out waiting for Studio plugin connection on port 0. The plugin dials port ${DEFAULT_STUDIO_PORT.toString()} unless ReplicatedStorage sets the ${STUDIO_PORT_ATTRIBUTE} attribute to this port.`,
			);
		});

		it("should not count the wait for the plugin connection in the run timeout", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useClockTimers(onTestFinished);
			const run = startTimedRun();

			await vi.advanceTimersByTimeAsync(6000);
			await run.connectAsync();
			run.reportReady();
			await vi.advanceTimersByTimeAsync(RUN_LIMIT - 1);
			run.sendResults();

			await expect(run.settled).resolves.toHaveProperty("rawResults", [expect.anything()]);
		});

		it("should not count the start of the play server in the run timeout", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useClockTimers(onTestFinished);
			const run = startTimedRun();

			await run.connectAsync();
			await vi.advanceTimersByTimeAsync(9000);
			run.reportReady();
			await vi.advanceTimersByTimeAsync(RUN_LIMIT - 1);
			run.sendResults();

			await expect(run.settled).resolves.toHaveProperty("rawResults", [expect.anything()]);
		});

		it("should end the run one timeout after the play server is ready for tests", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useClockTimers(onTestFinished);
			const run = startTimedRun();

			await run.connectAsync();
			await vi.advanceTimersByTimeAsync(9000);
			run.reportReady();
			await vi.advanceTimersByTimeAsync(RUN_LIMIT);

			await expect(run.settled).resolves.toHaveProperty(
				"message",
				"Timed out waiting for the Studio plugin to return results",
			);
		});

		it("should name the setup when the play server is never ready for tests", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useClockTimers(onTestFinished);
			const run = startTimedRun();

			await run.connectAsync();
			await vi.advanceTimersByTimeAsync(SETUP_LIMIT);

			await expect(run.settled).resolves.toHaveProperty(
				"message",
				[
					`Studio setup timed out: the play server did not report that it was ready for tests, and sent no result, within ${SETUP_LIMIT.toString()}ms of the start of the run.`,
					"  On a slow machine, set JEST_ROBLOX_STUDIO_BOOT_TIMEOUT to allow a slower setup.",
					"  A Studio plugin older than this CLI does not report it: update the jest-roblox Studio plugin.",
				].join("\n"),
			);
		});

		it("should take the setup limit from the boot timeout of the environment", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useClockTimers(onTestFinished);
			vi.stubEnv("JEST_ROBLOX_STUDIO_BOOT_TIMEOUT", "2000");
			onTestFinished(() => {
				vi.unstubAllEnvs();
			});
			const run = startTimedRun({ bootTimeout: undefined });

			await run.connectAsync();
			await vi.advanceTimersByTimeAsync(3 * 2000 + RUN_LIMIT);

			await expect(run.settled).resolves.toHaveProperty(
				"message",
				expect.stringContaining("within 16000ms of the start of the run"),
			);
		});

		it("should end the run of a plugin that does not report that it is ready when its result arrives", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useClockTimers(onTestFinished);
			const run = startTimedRun();

			await run.connectAsync();
			await vi.advanceTimersByTimeAsync(2000);
			run.sendResults();

			await expect(run.settled).resolves.toHaveProperty("timing.executionMs", 2000);
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should take a result from a plugin that does not report that it is ready", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useClockTimers(onTestFinished);
			const run = startTimedRun();

			await run.connectAsync();
			await vi.advanceTimersByTimeAsync(SETUP_LIMIT - 1);
			run.sendResults();

			await expect(run.settled).resolves.toHaveProperty("rawResults", [expect.anything()]);
		});

		it("should stop listening for the play server when the run ends", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useClockTimers(onTestFinished);
			const run = startTimedRun();
			const listeners = run.wss.listenerCount("connection");

			await run.connectAsync();
			run.sendResults();
			await run.settled;
			run.reportReady();

			expect(run.wss.listenerCount("connection")).toBe(listeners);
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should throw when the plugin disconnects before sending results", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useSelectionTimers(onTestFinished);

			const promise = startWithSocketAsync((socket) => {
				socket.emit("close");
			});

			await expect(promise).rejects.toThrowWithMessage(
				Error,
				"Studio plugin disconnected before sending results",
			);
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should reject when the plugin sends a malformed message", async ({ expect }) => {
			expect.assertions(1);

			const promise = startWithSocketAsync((socket) => {
				socket.emit("message", Buffer.from(JSON.stringify({ type: "wrong" })));
			});

			await expect(promise).rejects.toThrowWithMessage(Error, /Invalid plugin message/);
		});

		it("should reject when the websocket emits an error", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useSelectionTimers(onTestFinished);

			const promise = startWithSocketAsync((socket) => {
				socket.emit("error", new Error("socket error"));
			});

			await expect(promise).rejects.toThrowWithMessage(Error, "socket error");
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should reject when the server emits an error", async ({ expect }) => {
			expect.assertions(1);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(singleJobOptions);

			const wss = getLastCreatedServer()!;

			queueMicrotask(() => {
				wss.emit("error", new Error("server error"));
			});

			await expect(promise).rejects.toThrowWithMessage(Error, "server error");
		});

		it("should ignore messages whose requestId does not match", async ({ expect }) => {
			expect.assertions(1);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(singleJobOptions);

			const wss = getLastCreatedServer()!;
			const socket = new MockWebSocket();

			socket.send.mockImplementation((data) => {
				const message = pluginRequest.assert(JSON.parse(data));
				queueMicrotask(() => {
					socket.emit(
						"message",
						Buffer.from(
							JSON.stringify({
								jestOutput: "wrong",
								protocolVersion: STUDIO_PROTOCOL_VERSION,
								requestId: "wrong-id",
								type: "results",
							}),
						),
					);
					socket.emit(
						"message",
						Buffer.from(
							JSON.stringify({
								jestOutput: envelope([{ jestOutput: successResult() }]),
								protocolVersion: STUDIO_PROTOCOL_VERSION,
								requestId: message.requestId,
								type: "results",
							}),
						),
					);
				});
			});

			connectPlugin({ socket, wss });

			const { rawResults } = await promise;

			expect(rawResults).toHaveLength(1);
		});

		it("should reuse the same WebSocketServer across successive runTests calls", async ({
			expect,
		}) => {
			expect.assertions(2);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});

			const firstPromise = backend.runTestsAsync(singleJobOptions);
			const firstWss = getLastCreatedServer()!;
			connectAndReply(firstWss, {});
			await firstPromise;

			const secondPromise = backend.runTestsAsync(singleJobOptions);
			const secondWss = getLastCreatedServer()!;
			connectAndReply(secondWss, {});
			await secondPromise;

			expect(secondWss).toBe(firstWss);
			expect(firstWss.close).not.toHaveBeenCalled();
		});

		it("should surface a top-level whole-run error instead of the count-mismatch guard", async ({
			expect,
		}) => {
			expect.assertions(2);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(
				studioRequest({ jobs: [job("alpha"), job("beta")] }),
			);

			const wss = getLastCreatedServer()!;
			connectAndReply(wss, {
				rawJestOutput: JSON.stringify({
					err: "LoadString must be enabled in ServerScriptService to run tests",
					success: false,
				}),
			});

			await expect(promise).rejects.toThrow(
				/LoadString must be enabled in ServerScriptService to run tests/,
			);
			await expect(promise).rejects.not.toThrow(/entries but request had/);
		});

		it("should terminate the underlying WebSocketServer via close()", async ({ expect }) => {
			expect.assertions(2);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(singleJobOptions);
			const wss = getLastCreatedServer()!;
			connectAndReply(wss, {});
			await promise;

			backend.closeAsync();

			expect(wss.close).toHaveBeenCalledExactlyOnceWith();

			backend.closeAsync();

			expect(wss.close).toHaveBeenCalledExactlyOnceWith();
		});

		it("should listen on a real server when given no server factory", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useSelectionTimers(onTestFinished);
			const backend = new StudioBackend({ port: 0 });
			onTestFinished(() => {
				backend.closeAsync();
			});

			const rejection = expect(
				backend.runTestsAsync(timed(singleJobOptions, 1)),
			).rejects.toThrowWithMessage(Error, /Timed out waiting for Studio plugin connection/);
			await vi.runAllTimersAsync();
			await rejection;
		});

		it("should terminate the connected plugin socket on close so the CLI can exit", async ({
			expect,
		}) => {
			expect.assertions(1);

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const promise = backend.runTestsAsync(singleJobOptions);
			const wss = getLastCreatedServer()!;
			const socket = connectAndReply(wss, {});
			await promise;

			backend.closeAsync();

			expect(socket.terminate).toHaveBeenCalledExactlyOnceWith();
		});

		it("should stop the pending selection on close so the CLI can exit", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			onTestFinished(() => {
				vi.useRealTimers();
			});

			const backend = new StudioBackend({
				port: 0,
				webSocketServerFactory,
			});
			const settled = backend.runTestsAsync(singleJobOptions).catch((err) => err);
			backend.closeAsync();

			const caught = await settled;
			assert(caught instanceof Error);

			expect(vi.getTimerCount()).toBe(0);
		});
	});
});
