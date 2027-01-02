import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";

import { type } from "arktype";
import { Buffer } from "node:buffer";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import * as path from "node:path";
import nodeProcess from "node:process";
import type { Except } from "type-fest";
import { assert, it as baseIt, describe, type Mock, type TestContext, vi } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import {
	getLastCreatedServer,
	mockWebSocketServerFactory as webSocketServerFactory,
} from "#test/helpers/unit/mock-web-socket-server.ts";
import { MockWebSocket } from "#test/helpers/unit/mock-web-socket.ts";
import { projectJob } from "#test/helpers/unit/project-job.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import { writingRojoExec } from "#test/helpers/unit/rojo-exec.ts";
import { NO_STUDIO_LOG } from "#test/helpers/unit/studio-cli-logs.ts";
import {
	envelope,
	studioRequest,
	successResult,
	timed,
} from "#test/helpers/unit/studio-request.ts";
import { warmUp } from "#test/helpers/unit/warm-up.ts";
import type { ResolvedConfig } from "../../../config/resolved/resolved-config.ts";
import type { ConfiguredJob } from "../../../executor/executor-types.ts";
import type { FileSystem } from "../../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";
import type { RunProgress } from "../../../progress/run-progress.ts";
import { PLUGIN_KEY_MISMATCH, STUDIO_PROTOCOL_VERSION } from "../../../protocol/backends/studio.ts";
import type { ManagedPluginInstall } from "../plugin/runner-plugin.ts";
import type { WebSocketServerFactory } from "../plugin/web-socket-server-factory.ts";
import type { StudioCliLauncher, StudioCliProcess, StudioRunLauncher } from "./cli-types.ts";
import { StudioCliBackend, type StudioCliOptions } from "./cli.ts";
import type { StudioHostRun } from "./host/host-launcher.ts";

interface FakeProcess extends StudioCliProcess {
	emitError: (error: Error) => void;
	kill: Mock<StudioCliProcess["kill"]>;
	killOnLockRelease: Mock<StudioCliProcess["killOnLockRelease"]>;
}

interface ReplyOptions {
	entries?: Array<{ gameOutput?: string; jestOutput: string }>;
	gameOutput?: string;
	omitProtocolVersion?: boolean;
	pluginKey?: string;
	pluginVersion?: string;
	protocolVersion?: number;
	rawJestOutput?: string;
}

type ControlFrame = "nilReturn" | "pluginReady" | "started";

function job(displayName: string, overrides: Partial<ResolvedConfig> = {}): ConfiguredJob {
	return projectJob({
		config: {
			...createResolvedConfig(),
			backend: "studio-cli",
			rojoProject: "default.project.json",
			rootDir: "/repo",
			...overrides,
		},
		displayColor: `${displayName}-color`,
		displayName,
		testFiles: [`${displayName}/test.spec.ts`],
	});
}

function useResultDeadlineTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function makeFakeProcess(): FakeProcess {
	const errors = new EventEmitter();
	return {
		emitError: (error) => {
			errors.emit("error", error);
		},
		kill: vi.fn<StudioCliProcess["kill"]>(),
		killOnLockRelease: vi.fn<StudioCliProcess["killOnLockRelease"]>(),
		onError: (listener) => {
			errors.on("error", listener);
		},
		onExit: vi.fn<StudioCliProcess["onExit"]>(),
	};
}

function readRequestId(fileSystem: FileSystem, args: Array<string>): string {
	const bootstrapPath = args[args.indexOf("--runScriptFile") + 1]!;
	const bootstrap = fileSystem.readFileSync(bootstrapPath, "utf8");
	return /REQUEST_ID = \[=*\[(.+?)\]=*\]/.exec(bootstrap)![1]!;
}

function readRunScriptFile(args: Array<string>): string {
	return args[args.indexOf("--runScriptFile") + 1]!;
}

function readOutputFile(args: Array<string>): string {
	return args[args.indexOf("--outputFile") + 1]!;
}

function controlFrame(requestId: string, frame: ControlFrame): string {
	return JSON.stringify({ requestId, type: frame });
}

function resultFrame(requestId: string, reply: ReplyOptions): string {
	const frame = {
		gameOutput: reply.gameOutput ?? "[]",
		jestOutput:
			reply.rawJestOutput ?? envelope(reply.entries ?? [{ jestOutput: successResult() }]),
		pluginKey: reply.pluginKey,
		requestId,
		type: "results",
	};
	return JSON.stringify(
		reply.omitProtocolVersion === true
			? frame
			: {
					...frame,
					pluginVersion: reply.pluginVersion,
					protocolVersion: reply.protocolVersion ?? STUDIO_PROTOCOL_VERSION,
				},
	);
}

function replyWith({
	fileSystem,
	onLaunch,
	reply = {},
}: {
	readonly fileSystem: FileSystem;
	readonly onLaunch?: ((request: Parameters<StudioCliLauncher>[0]) => void) | undefined;
	readonly reply?: ReplyOptions;
}) {
	const process = makeFakeProcess();
	return {
		launch: (request: Parameters<StudioCliLauncher>[0]) => {
			onLaunch?.(request);
			queueMicrotask(() => {
				const server = getLastCreatedServer();
				if (server === undefined) {
					return;
				}

				const socket = new MockWebSocket();
				server.emit("connection", socket);
				socket.emit(
					"message",
					Buffer.from(resultFrame(readRequestId(fileSystem, request.args), reply)),
				);
			});
			return process;
		},
		process,
	};
}

function bootingStudio(fileSystem: FileSystem) {
	const process = makeFakeProcess();
	const socket = new MockWebSocket();
	let args: Array<string> = [];
	return {
		launch: (request: Parameters<StudioCliLauncher>[0]) => {
			({ args } = request);
			queueMicrotask(() => {
				getLastCreatedServer()!.emit("connection", socket);
			});
			return process;
		},
		outputFile: () => readOutputFile(args),
		process,
		send: (frame: "pluginReady" | "results" | "started") => {
			const requestId = readRequestId(fileSystem, args);
			socket.emit(
				"message",
				Buffer.from(
					frame === "results"
						? resultFrame(requestId, {})
						: controlFrame(requestId, frame),
				),
			);
		},
	};
}

function earlyEndStudio(fileSystem: FileSystem) {
	const process = makeFakeProcess();
	let args: Array<string> = [];
	function requestId(): string {
		return readRequestId(fileSystem, args);
	}

	return {
		args: (): Array<string> => args,
		connect: (): MockWebSocket => {
			const socket = new MockWebSocket();
			getLastCreatedServer()!.emit("connection", socket);
			return socket;
		},
		launch: (request: Parameters<StudioCliLauncher>[0]) => {
			({ args } = request);
			return process;
		},
		process,
		send: (socket: MockWebSocket, frame: ControlFrame) => {
			socket.emit("message", Buffer.from(controlFrame(requestId(), frame)));
		},
		sendResult: (socket: MockWebSocket, reply: ReplyOptions = {}) => {
			socket.emit("message", Buffer.from(resultFrame(requestId(), reply)));
		},
	};
}

function relayFrame(requestId: string): string {
	return JSON.stringify({ requestId, type: "nilRelay" });
}

const PLUGIN_KEY = "1.2.3-abcdef01";

type RojoExec = (
	file: string,
	args: Array<string>,
	options: object,
	done: (error: Error | null, stdout: string, stderr: string) => void,
) => void;

async function immediateGateAsync(): Promise<() => void> {
	return vi.fn<() => void>();
}

function installed(): () => Promise<ManagedPluginInstall | undefined> {
	return async () => ({ key: PLUGIN_KEY, manualPlugins: [] });
}

function captureBootstrap(fileSystem: FileSystem, reply: ReplyOptions = {}) {
	let bootstrap = "";
	const { launch } = replyWith({
		fileSystem,
		onLaunch: (request) => {
			bootstrap = fileSystem.readFileSync(readRunScriptFile(request.args), "utf8");
		},
		reply,
	});
	return { bootstrap: () => bootstrap, launch };
}

function readPayload(bootstrap: string): string {
	return /JSONDecode\(\[=*\[(.+?)\]=*\]\)/.exec(bootstrap)![1]!;
}

function localBackend(
	options: Except<StudioCliOptions, "platform"> & Partial<Pick<StudioCliOptions, "platform">>,
): StudioCliBackend {
	return new StudioCliBackend({
		acquireSignInGateAsync: immediateGateAsync,
		platform: "linux",
		studioHost: "off",
		webSocketServerFactory,
		...options,
	});
}

function backendBuildingPlugin(
	fileSystem: FileSystem,
	options: { readonly launch: StudioCliLauncher; readonly pluginsDirectory?: string },
): StudioCliBackend {
	const execFile = vi.fn<RojoExec>(writingRojoExec({ bytes: "rbxm-bytes", fileSystem }));
	return localBackend({
		childProcess: fromAny({ execFile }),
		discover: () => "C:/Studio/RobloxStudioBeta.exe",
		environment: { LOCALAPPDATA: "/local" },
		fileSystem,
		platform: "win32",
		...options,
	});
}

function makeBackend({
	extra = {},
	fileSystem,
	launch,
}: {
	readonly extra?: Partial<StudioCliOptions>;
	readonly fileSystem: FileSystem;
	readonly launch: StudioCliLauncher;
}): StudioCliBackend {
	return localBackend({
		childProcess: fromAny({}),
		discover: () => "C:/Studio/RobloxStudioBeta.exe",
		fileSystem,
		installPluginAsync: installed(),
		launch,
		...extra,
	});
}

function startBootingRun({
	extra = {},
	onTestFinished,
}: {
	extra?: Partial<StudioCliOptions>;
	onTestFinished: TestContext["onTestFinished"];
}) {
	const { fileSystem } = createMemoryFileSystem();
	useResultDeadlineTimers(onTestFinished);
	const studio = bootingStudio(fileSystem);
	const settled = makeBackend({ extra, fileSystem, launch: studio.launch })
		.runTestsAsync(timed(singleJob, 400))
		.catch((err) => err);
	return { settled, studio };
}

function backendReplying(fileSystem: FileSystem, reply: ReplyOptions = {}): StudioCliBackend {
	return makeBackend({ fileSystem, launch: replyWith({ fileSystem, reply }).launch });
}

function workspaceJob({
	displayName,
	packageName,
}: {
	readonly displayName: string;
	readonly packageName: string;
}): ConfiguredJob {
	return projectJob({
		...job(displayName, {
			placeFile: "/repo/.jest-roblox/workspace/synthesized.rbxl",
		}),
		pkg: packageName,
	});
}

const SERVER_TURNS = 50;

const singleJob = studioRequest({ jobs: [job("")] });

const it = baseIt.extend(
	"warm",
	{ auto: true, scope: "file" },
	warmUp(async () => {
		const { fileSystem } = createMemoryFileSystem();
		await backendReplying(fileSystem).runTestsAsync(singleJob);
		await backendBuildingPlugin(fileSystem, {
			launch: replyWith({ fileSystem, reply: {} }).launch,
			pluginsDirectory: "D:/Studio/Plugins",
		}).runTestsAsync(singleJob);
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		vi.useRealTimers();
	}),
);

describe(StudioCliBackend, () => {
	it("should install the plugin and start Studio through a connected studio host", async ({
		expect,
	}) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem();
		const { launch } = replyWith({ fileSystem, reply: {} });
		const hostLaunch = vi.fn<StudioRunLauncher>((request) => {
			return {
				...launch({ ...request, studioPath: "C:/host/RobloxStudioBeta.exe" }),
				studioLogDirectory: "/repo/studio-host-logs",
			};
		});
		const localInstall = vi.fn<() => Promise<ManagedPluginInstall | undefined>>();
		const hostInstall = vi
			.fn<StudioHostRun["installPluginAsync"]>()
			.mockResolvedValue({ key: PLUGIN_KEY, manualPlugins: [] });
		const backend = makeBackend({
			extra: {
				connectStudioHostAsync: async () => {
					return {
						close: vi.fn<() => void>(),
						installPluginAsync: hostInstall,
						launch: hostLaunch,
					};
				},
				installPluginAsync: localInstall,
			},
			fileSystem,
			launch: vi.fn<StudioCliLauncher>(),
		});

		await backend.runTestsAsync(singleJob);

		expect(hostInstall).toHaveBeenCalledOnce();
		expect(localInstall).not.toHaveBeenCalled();
		expect(hostLaunch).toHaveBeenCalledOnce();
	});

	it("should close the studio host connection after the run", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();
		const close = vi.fn<() => void>();
		const backend = makeBackend({
			extra: {
				connectStudioHostAsync: async () => {
					return {
						close,
						installPluginAsync: vi
							.fn<StudioHostRun["installPluginAsync"]>()
							.mockRejectedValue(new Error("version mismatch")),
						launch: vi.fn<StudioRunLauncher>(),
					};
				},
			},
			fileSystem,
			launch: vi.fn<StudioCliLauncher>(),
		});

		await expect(backend.runTestsAsync(singleJob)).rejects.toThrow("version mismatch");
		expect(close).toHaveBeenCalledOnce();
	});

	it("should read Studio's own log from the studio host's log folder", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		useResultDeadlineTimers(onTestFinished);
		const studio = bootingStudio(fileSystem);
		const hostLogs = path.resolve("/repo/studio-host-logs");
		const ownLog = path.join(hostLogs, "0.1_Studio_X_last.log");
		const backend = makeBackend({
			extra: {
				bootTimeout: 100,
				connectStudioHostAsync: async () => {
					return {
						close: vi.fn<() => void>(),
						installPluginAsync: vi
							.fn<StudioHostRun["installPluginAsync"]>()
							.mockResolvedValue({ key: PLUGIN_KEY, manualPlugins: [] }),
						launch: (request) => {
							fileSystem.mkdirSync(hostLogs, { recursive: true });
							fileSystem.writeFileSync(
								ownLog,
								`--runScriptFile ${request.runScriptFile}\n`,
							);
							return {
								...studio.launch({
									...request,
									studioPath: "C:/host/RobloxStudioBeta.exe",
								}),
								studioLogDirectory: hostLogs,
							};
						},
					};
				},
			},
			fileSystem,
			launch: vi.fn<StudioCliLauncher>(),
		});

		const settled = backend.runTestsAsync(timed(singleJob, 400)).catch((err) => err);
		await vi.advanceTimersByTimeAsync(100);
		const caught = await settled;

		assert(caught instanceof Error);

		expect(caught.message).toContain(`Studio's own log: ${ownLog}`);
	});

	it("should run a single-project suite end-to-end and return one rawResult", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem();

		const now = vi.spyOn(Date, "now").mockReturnValueOnce(100).mockReturnValueOnce(145);
		onTestFinished(() => {
			now.mockRestore();
		});

		const { rawResults, timing } = await backendReplying(fileSystem).runTestsAsync(singleJob);

		expect(rawResults).toHaveLength(1);
		expect(rawResults[0]!.entry.jestOutput).toContain('"numPassedTests":2');
		expect(timing).toStrictEqual({ executionMs: 45, slots: 1 });
	});

	it("should close the tests progress stage after the result arrives", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();
		const done = vi.fn<() => void>();
		const begin = vi.fn<RunProgress["begin"]>(() => done);

		await backendReplying(fileSystem).runTestsAsync(
			studioRequest({
				...singleJob,
				progress: fromPartial({ begin }),
			}),
		);

		expect(begin).toHaveBeenCalledExactlyOnceWith("tests", "1 project");
		expect(done).toHaveBeenCalledExactlyOnceWith();
	});

	it("should return one rawResult per job, in submitted order, for a multi-project run", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();

		const backend = backendReplying(fileSystem, {
			entries: [
				{ gameOutput: "11", jestOutput: successResult() },
				{ gameOutput: "22", jestOutput: successResult() },
			],
		});

		const { rawResults } = await backend.runTestsAsync(
			studioRequest({ jobs: [job("alpha"), job("beta")] }),
		);

		expect(rawResults).toHaveLength(2);
		expect(rawResults.map((raw) => raw.entry.gameOutput)).toStrictEqual(["11", "22"]);
	});

	it("should bind the run server to loopback on an OS-assigned port", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		const factory = vi.fn<WebSocketServerFactory>(webSocketServerFactory);

		await makeBackend({
			extra: {
				webSocketServerFactory: factory,
			},
			fileSystem,
			launch: replyWith({ fileSystem }).launch,
		}).runTestsAsync(singleJob);

		expect(factory).toHaveBeenCalledExactlyOnceWith({ host: "127.0.0.1", port: 0 });
	});

	it("should surface the frame gameOutput as the fallback on each rawResult", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const fallback = JSON.stringify([{ message: "hi", messageType: 0, timestamp: 0 }]);
		const backend = backendReplying(fileSystem, {
			entries: [{ jestOutput: successResult() }],
			gameOutput: fallback,
		});

		const { rawResults } = await backend.runTestsAsync(singleJob);

		expect(rawResults[0]!.fallbackGameOutput).toBe(fallback);
	});

	it("should ask the run for the managed plugin's key", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const { bootstrap, launch } = captureBootstrap(fileSystem);

		await makeBackend({ fileSystem, launch }).runTestsAsync(singleJob);

		expect(bootstrap()).toContain(`"pluginKey":"${PLUGIN_KEY}"`);
	});

	it("should ask for no key where no managed plugin was installed", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const { bootstrap, launch } = captureBootstrap(fileSystem);

		await makeBackend({
			extra: {
				installPluginAsync: async () => {},
			},
			fileSystem,
			launch,
		}).runTestsAsync(singleJob);

		expect(bootstrap()).not.toContain("pluginKey");
	});

	it("should install no plugin when Studio cannot be found", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();
		const installPluginAsync = vi.fn<() => Promise<undefined>>(async () => {});

		await expect(
			makeBackend({
				extra: {
					discover: () => {
						throw new Error("Roblox Studio not found.");
					},
					installPluginAsync,
				},
				fileSystem,
				launch: replyWith({ fileSystem }).launch,
			}).runTestsAsync(singleJob),
		).rejects.toThrowWithMessage(Error, "Roblox Studio not found.");
		expect(installPluginAsync).not.toHaveBeenCalled();
	});

	it("should install the managed plugin before Studio launches", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		const order: Array<string> = [];
		const { launch } = replyWith({
			fileSystem,
			onLaunch: () => {
				order.push("launch");
			},
			reply: {},
		});

		await makeBackend({
			extra: {
				installPluginAsync: async (workDirectory) => {
					order.push(`install ${posixPath(workDirectory)}`);
				},
			},
			fileSystem,
			launch,
		}).runTestsAsync(singleJob);

		expect(order).toStrictEqual([
			`install ${posixPath(path.resolve("/repo/.jest-roblox/studio-cli"))}`,
			"launch",
		]);
	});

	it("should tell the plugin the run budget it must finish inside", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();

		const { bootstrap, launch } = captureBootstrap(fileSystem, {
			entries: [{ jestOutput: successResult() }, { jestOutput: successResult() }],
		});

		const result = await makeBackend({ fileSystem, launch }).runTestsAsync(
			timed(studioRequest({ jobs: [job("alpha"), job("beta")], vmParallel: 2 }), 120_000),
		);

		expect(bootstrap()).toContain('"runBudgetMs":120000');
		expect(result.timing.slots).toBe(2);
	});

	it("should write a bootstrap that drives ExecuteRunModeAsync over a result socket", async ({
		expect,
	}) => {
		expect.assertions(5);

		const { fileSystem } = createMemoryFileSystem();

		const { bootstrap, launch } = captureBootstrap(fileSystem, {
			entries: [{ jestOutput: successResult() }],
		});
		const backend = makeBackend({ fileSystem, launch });

		await backend.runTestsAsync(
			studioRequest({ jobs: [job("alpha", { testNamePattern: "alpha-pattern" })] }),
		);

		expect(bootstrap()).toContain("ExecuteRunModeAsync");
		expect(bootstrap()).toContain("alpha-pattern");
		expect(bootstrap()).toContain("CreateWebStreamClient");
		expect(bootstrap()).toContain("ws://localhost:");

		const stableBootstrap = bootstrap()
			.replaceAll(
				/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gu,
				"<request-id>",
			)
			.replaceAll(/ws:\/\/localhost:\d+/gu, "ws://localhost:<port>");

		expect(stableBootstrap).toMatchSnapshot();
	});

	it("should ask for a plugin update when no managed plugin was installed", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const backend = makeBackend({
			extra: {
				installPluginAsync: async () => {},
			},
			fileSystem,
			launch: replyWith({ fileSystem, reply: { protocolVersion: 2 } }).launch,
		});

		await expect(backend.runTestsAsync(singleJob)).rejects.toThrow(
			"Update the jest-roblox Studio plugin to match this CLI version.",
		);
	});

	it("should carry a large jestOutput through the socket frame intact (no print cap)", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();

		const bigName = "x".repeat(200_000);
		const jestOutput = envelope([{ jestOutput: `{"success":true,"value":"${bigName}"}` }]);
		const backend = backendReplying(fileSystem, { rawJestOutput: jestOutput });

		const { rawResults } = await backend.runTestsAsync(singleJob);

		expect(rawResults).toHaveLength(1);
		expect(rawResults[0]!.entry.jestOutput).toContain(bigName);
	});

	it("should surface a whole-run plugin error (success:false) as its message", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const backend = backendReplying(fileSystem, {
			rawJestOutput: JSON.stringify({ err: "plugin produced no result", success: false }),
		});

		await expect(backend.runTestsAsync(singleJob)).rejects.toThrow(/plugin produced no result/);
	});

	it("should ignore non-result frames and resolve on the matching result", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(5);

		const { fileSystem } = createMemoryFileSystem();
		useResultDeadlineTimers(onTestFinished);

		const process = makeFakeProcess();
		let socket: MockWebSocket | undefined;
		const { rawResults } = await makeBackend({
			fileSystem,
			launch: (request) => {
				queueMicrotask(() => {
					const server = getLastCreatedServer()!;
					socket = new MockWebSocket();
					server.emit("connection", socket);
					socket.emit("message", Buffer.from("not json {{"));
					socket.emit("message", Buffer.from(JSON.stringify({ hello: 1, type: "log" })));
					socket.emit(
						"message",
						Buffer.from(
							resultFrame("a-different-request", {
								entries: [{ jestOutput: successResult({ numPassedTests: 99 }) }],
							}),
						),
					);
					const frame = Buffer.from(
						resultFrame(readRequestId(fileSystem, request.args), {}),
					);
					socket.emit("message", frame);
					socket.emit("message", frame);
				});
				return process;
			},
		}).runTestsAsync(singleJob);

		expect(rawResults).toHaveLength(1);
		expect(rawResults[0]!.entry.jestOutput).toBe(successResult());
		expect(vi.getTimerCount()).toBe(0);
		expect(socket!.terminate).toHaveBeenCalledExactlyOnceWith();
		expect(getLastCreatedServer()!.close).toHaveBeenCalledExactlyOnceWith();
	});

	it("should reject with a timeout when started tests send no result frame", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem();

		useResultDeadlineTimers(onTestFinished);

		const studio = bootingStudio(fileSystem);
		const backend = makeBackend({ fileSystem, launch: studio.launch });

		const settled = backend.runTestsAsync(timed(singleJob, 40)).catch((err) => err);
		await vi.advanceTimersByTimeAsync(0);
		studio.send("started");
		studio.send("pluginReady");
		await vi.runAllTimersAsync();
		const caught = await settled;

		assert(caught instanceof Error);

		expect(caught.message).toBe(
			[
				"studio-cli: Studio run timed out after 40ms.",
				`  Studio log: ${path.normalize(studio.outputFile())}`,
			].join("\n"),
		);
		expect(studio.process.kill).toHaveBeenCalledExactlyOnceWith();
		expect(getLastCreatedServer()!.close).toHaveBeenCalledExactlyOnceWith();
	});

	it("should launch the next Studio as soon as the first starts running tests", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(4);

		useResultDeadlineTimers(onTestFinished);
		const first = createMemoryFileSystem();
		const second = createMemoryFileSystem();
		const studio = bootingStudio(first.fileSystem);
		const gate = Promise.withResolvers<void>();
		const release = vi.fn<() => void>();
		const launch = vi.fn<StudioCliLauncher>(
			replyWith({ fileSystem: second.fileSystem }).launch,
		);
		const running = makeBackend({
			extra: { acquireSignInGateAsync: async () => gate.resolve },
			fileSystem: first.fileSystem,
			launch: studio.launch,
		}).runTestsAsync(singleJob);
		await vi.advanceTimersByTimeAsync(0);
		const queued = makeBackend({
			extra: {
				acquireSignInGateAsync: async () => {
					await gate.promise;
					return release;
				},
				bootTimeout: 100,
			},
			fileSystem: second.fileSystem,
			launch,
		}).runTestsAsync(timed(singleJob, 40));

		await vi.advanceTimersByTimeAsync(150);

		expect(launch).not.toHaveBeenCalled();

		studio.send("started");
		await vi.advanceTimersByTimeAsync(0);

		expect(launch).toHaveBeenCalledOnce();
		expect(release).toHaveBeenCalledOnce();
		expect(studio.process.killOnLockRelease).not.toHaveBeenCalled();

		studio.send("results");
		await Promise.all([running, queued]);
	});

	it("should keep the gate until a failed boot finishes teardown", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const release = vi.fn<() => void>();
		const stopped = Promise.withResolvers<void>();
		const { settled, studio } = startBootingRun({
			extra: { acquireSignInGateAsync: async () => release, bootTimeout: 100 },
			onTestFinished,
		});
		studio.process.kill.mockReturnValue(stopped.promise);
		await vi.advanceTimersByTimeAsync(100);

		expect(release).not.toHaveBeenCalled();

		stopped.reject(new Error("teardown failed"));
		await settled;

		expect(release).toHaveBeenCalledOnce();
	});

	it("should close the result server without launching if the gate times out", async ({
		expect,
	}) => {
		expect.assertions(5);

		const { fileSystem } = createMemoryFileSystem();
		const previous = getLastCreatedServer();
		const launch = vi.fn<StudioCliLauncher>();
		const acquireSignInGateAsync = vi
			.fn<() => Promise<Error>>()
			.mockResolvedValue(new Error("sign-in gate timeout"));
		const backend = makeBackend({
			extra: { acquireSignInGateAsync, bootTimeout: 300, gracefulShutdownTimeout: 200 },
			fileSystem,
			launch,
		});

		await expect(backend.runTestsAsync(singleJob)).rejects.toThrow("sign-in gate timeout");
		expect(acquireSignInGateAsync).toHaveBeenCalledExactlyOnceWith({ maxWaitMs: 2000 });
		expect(launch).not.toHaveBeenCalled();
		expect(getLastCreatedServer()).not.toBe(previous);
		expect(getLastCreatedServer()!.close).toHaveBeenCalledOnce();
	});

	it("should start the run timeout once the bootstrap reports the run started", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		useResultDeadlineTimers(onTestFinished);

		const studio = bootingStudio(fileSystem);
		const backend = makeBackend({
			extra: { bootTimeout: 100 },
			fileSystem,
			launch: studio.launch,
		});

		const settled = backend.runTestsAsync(timed(singleJob, 40));
		await vi.advanceTimersByTimeAsync(60);
		studio.send("started");
		await vi.advanceTimersByTimeAsync(30);
		studio.send("results");
		const { rawResults } = await settled;

		expect(rawResults).toHaveLength(1);
	});

	it("should not count the play server's setup against the run timeout", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		useResultDeadlineTimers(onTestFinished);

		const studio = bootingStudio(fileSystem);
		const settled = makeBackend({ fileSystem, launch: studio.launch })
			.runTestsAsync(timed(singleJob, 30_000))
			.catch((err) => err);
		await vi.advanceTimersByTimeAsync(0);
		studio.send("started");
		await vi.advanceTimersByTimeAsync(20_700);
		studio.send("pluginReady");
		await vi.advanceTimersByTimeAsync(29_999);
		studio.send("results");

		await expect(settled).resolves.toHaveProperty("rawResults.length", 1);
	});

	it("should reject when the run never starts within the boot timeout", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { settled, studio } = startBootingRun({
			extra: { bootTimeout: 100 },
			onTestFinished,
		});
		await vi.advanceTimersByTimeAsync(100);
		const caught = await settled;

		assert(caught instanceof Error);

		expect(caught.message).toBe(
			[
				"studio-cli: Studio did not start the run within 100ms.",
				NO_STUDIO_LOG,
				"  On a slow machine, set JEST_ROBLOX_STUDIO_BOOT_TIMEOUT to allow a slower boot.",
				`  Studio log: ${path.normalize(studio.outputFile())}`,
			].join("\n"),
		);
		expect(studio.process.kill).toHaveBeenCalledExactlyOnceWith();
	});

	it("should name the launch step when the run never starts", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { settled, studio } = startBootingRun({
			extra: { bootTimeout: 100 },
			onTestFinished,
		});
		studio.process.launchStep = () => "Studio process 5 started after 9ms";
		await vi.advanceTimersByTimeAsync(100);

		await expect(settled).resolves.toHaveProperty(
			"message",
			expect.stringContaining("\n  Last launch step: Studio process 5 started after 9ms.\n"),
		);
	});

	it("should read the boot timeout from JEST_ROBLOX_STUDIO_BOOT_TIMEOUT", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		vi.stubEnv("JEST_ROBLOX_STUDIO_BOOT_TIMEOUT", "70");
		const { settled } = startBootingRun({ onTestFinished });
		await vi.advanceTimersByTimeAsync(70);
		const caught = await settled;

		assert(caught instanceof Error);

		expect(caught.message).toMatch(/did not start the run within 70ms/);
	});

	it.for(["45s", "0"])(
		"should reject a JEST_ROBLOX_STUDIO_BOOT_TIMEOUT of %j",
		(value, { expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_STUDIO_BOOT_TIMEOUT", value);

			expect(() => {
				return new StudioCliBackend({
					acquireSignInGateAsync: immediateGateAsync,
					childProcess: fromAny({}),
					fileSystem: createMemoryFileSystem().fileSystem,
					platform: "linux",
				});
			}).toThrow(
				`JEST_ROBLOX_STUDIO_BOOT_TIMEOUT must be a positive integer of milliseconds, got "${value}".`,
			);
		},
	);

	it.for([undefined, ""])(
		"should give Studio 45s to start the run when JEST_ROBLOX_STUDIO_BOOT_TIMEOUT is %j",
		async (value, { expect, onTestFinished }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_STUDIO_BOOT_TIMEOUT", value);
			const { settled } = startBootingRun({ onTestFinished });
			await vi.advanceTimersByTimeAsync(45_000);
			const caught = await settled;

			assert(caught instanceof Error);

			expect(caught.message).toMatch(/did not start the run within 45000ms/);
		},
	);

	it("should stop the boot timeout once the run starts", async ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { settled, studio } = startBootingRun({
			extra: { bootTimeout: 100 },
			onTestFinished,
		});
		await vi.advanceTimersByTimeAsync(0);
		studio.send("started");
		await vi.advanceTimersByTimeAsync(100);

		await expect(Promise.race([settled, Promise.resolve("still running")])).resolves.toBe(
			"still running",
		);
	});

	it("should leave no deadline armed when a started frame follows the result", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		useResultDeadlineTimers(onTestFinished);

		const studio = bootingStudio(fileSystem);
		const settled = makeBackend({ fileSystem, launch: studio.launch }).runTestsAsync(singleJob);
		await vi.advanceTimersByTimeAsync(0);
		studio.send("results");
		await settled;
		studio.send("started");

		expect(vi.getTimerCount()).toBe(0);
	});

	it("should reject when the result server errors", async ({ expect }) => {
		expect.assertions(3);

		const { fileSystem } = createMemoryFileSystem();

		const process = makeFakeProcess();

		await expect(
			makeBackend({
				fileSystem,
				launch: () => {
					queueMicrotask(() => {
						getLastCreatedServer()!.emit("error", new Error("EADDRINUSE"));
					});
					return process;
				},
			}).runTestsAsync(singleJob),
		).rejects.toThrow(/EADDRINUSE/);
		expect(process.kill).toHaveBeenCalledExactlyOnceWith();
		expect(getLastCreatedServer()!.close).toHaveBeenCalledExactlyOnceWith();
	});

	it("should reject when Studio fails to spawn", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();

		const process = makeFakeProcess();

		const cause = new Error("spawn ENOENT");
		const caught = await makeBackend({
			fileSystem,
			launch: () => {
				queueMicrotask(() => {
					process.emitError(cause);
				});
				return process;
			},
		})
			.runTestsAsync(singleJob)
			.catch((err) => err);

		assert(caught instanceof Error);

		expect(caught.message).toBe("spawn ENOENT");
		expect(caught.cause).toBe(cause);
	});

	it("should launch Studio with the RunScript task argument set", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();

		let captured: undefined | { args: Array<string>; studioPath: string };
		const { launch } = replyWith({
			fileSystem,
			onLaunch: (request) => {
				captured = { args: request.args, studioPath: request.studioPath };
			},
			reply: {},
		});
		const backend = makeBackend({ fileSystem, launch });

		await backend.runTestsAsync(singleJob);

		expect(captured!.studioPath).toBe("C:/Studio/RobloxStudioBeta.exe");
		expect(captured!.args).toStrictEqual(
			expect.arrayContaining([
				"--task",
				"RunScript",
				"--localPlaceFile",
				"--runScriptFile",
				"--outputFile",
				"--quitAfterExecution",
			]),
		);
	});

	it("should forward headed=true to the launch request when constructed headed", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		let wasHeadedRequested: boolean | undefined;
		const { launch } = replyWith({
			fileSystem,
			onLaunch: (request) => {
				wasHeadedRequested = request.headed;
			},
			reply: {},
		});

		await makeBackend({ extra: { headed: true }, fileSystem, launch }).runTestsAsync(singleJob);

		expect(wasHeadedRequested).toBeTrue();
	});

	it("should default headed to false in the launch request", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		let wasHeadedRequested: boolean | undefined;
		const { launch } = replyWith({
			fileSystem,
			onLaunch: (request) => {
				wasHeadedRequested = request.headed;
			},
			reply: {},
		});

		await makeBackend({ fileSystem, launch }).runTestsAsync(singleJob);

		expect(wasHeadedRequested).toBeFalse();
	});

	it.for([
		["auto", ["powershell.exe"]],
		["off", []],
	] as const)(
		"should check the Windows session as studioHost %s asks",
		async ([studioHost, commands], { expect }) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const execFile = vi.fn<RojoExec>((...args) => {
				args[3](null, "1\n", "");
			});
			const result = await makeBackend({
				extra: {
					childProcess: fromAny({ execFile }),
					environment: {},
					platform: "win32",
					studioHost,
				},
				fileSystem,
				launch: replyWith({ fileSystem }).launch,
			}).runTestsAsync(singleJob);

			expect(result.rawResults).toHaveLength(1);
			expect(execFile.mock.calls.map(([file]) => file)).toStrictEqual(commands);
		},
	);

	it("should pass the studioPath override to the discover seam", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const discover = vi.fn<(override: string | undefined) => string>(
			() => "C:/Studio/RobloxStudioBeta.exe",
		);
		const backend = localBackend({
			childProcess: fromAny({}),
			discover,
			fileSystem,
			installPluginAsync: installed(),
			launch: replyWith({ fileSystem }).launch,
			studioPath: "C:/override/RobloxStudioBeta.exe",
		});

		await backend.runTestsAsync(singleJob);

		expect(discover).toHaveBeenCalledWith("C:/override/RobloxStudioBeta.exe");
	});

	it("should name a deferred stop", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const backend = backendReplying(fileSystem, {
			rawJestOutput: envelope([{ jestOutput: successResult() }], { deferred: true }),
		});

		await expect(
			backend.runTestsAsync(
				studioRequest({
					jobs: [
						workspaceJob({ displayName: "a", packageName: "@scope/a" }),
						workspaceJob({ displayName: "b", packageName: "@scope/b" }),
					],
				}),
			),
		).rejects.toThrow(/^studio-cli backend deferred 1 of 2 jobs/);
	});

	it("should drive the staged workspace entries (pkg/project per job), not a configs payload", async ({
		expect,
	}) => {
		expect.assertions(4);

		const { fileSystem } = createMemoryFileSystem();

		const { bootstrap, launch } = captureBootstrap(fileSystem, {
			entries: [{ jestOutput: successResult() }, { jestOutput: successResult() }],
		});
		const backend = makeBackend({ fileSystem, launch });

		await backend.runTestsAsync(
			studioRequest({
				jobs: [
					workspaceJob({ displayName: "a", packageName: "@scope/a" }),
					workspaceJob({ displayName: "b", packageName: "@scope/b" }),
				],
			}),
		);

		expect(bootstrap()).toContain("workspace");
		expect(bootstrap()).toContain("@scope/a");
		expect(bootstrap()).toContain("@scope/b");
		expect(bootstrap()).toContain(`"resultBudgetBytes":${String(Number.MAX_SAFE_INTEGER)}`);
	});

	it("should tell the workspace runner to stop on the first failing package under --bail", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const { bootstrap, launch } = captureBootstrap(fileSystem, {
			entries: [{ jestOutput: successResult() }],
		});

		await makeBackend({ fileSystem, launch }).runTestsAsync(
			studioRequest({
				bail: true,
				jobs: [workspaceJob({ displayName: "a", packageName: "@scope/a" })],
			}),
		);

		const payload = readPayload(bootstrap());
		const request = type({ workspace: { "bail?": "boolean" } }).assert(JSON.parse(payload));

		expect(request.workspace.bail).toBeTrue();
	});

	it("should cap a workspace run's VM count at its entry count", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const { bootstrap, launch } = captureBootstrap(fileSystem, { entries: [] });

		await makeBackend({ fileSystem, launch })
			.runTestsAsync(
				timed(
					studioRequest({
						jobs: [
							workspaceJob({ displayName: "client", packageName: "@scope/a" }),
							workspaceJob({ displayName: "server", packageName: "@scope/a" }),
							workspaceJob({ displayName: "shared", packageName: "@scope/a" }),
							workspaceJob({ displayName: "b", packageName: "@scope/b" }),
						],
						vmParallel: "auto",
					}),
					120_000,
				),
			)
			.catch(() => {});

		const payload = readPayload(bootstrap());
		const request = type({
			workspace: { "runBudgetMs?": "number", "vmParallel?": "number" },
		}).assert(JSON.parse(payload));

		expect(request.workspace).toMatchObject({ runBudgetMs: 120_000, vmParallel: 4 });
	});

	it("should return one rawResult per workspace package, in submitted order", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();

		const backend = backendReplying(fileSystem, {
			entries: [
				{ gameOutput: "5", jestOutput: successResult() },
				{ gameOutput: "7", jestOutput: successResult() },
			],
		});

		const { rawResults } = await backend.runTestsAsync(
			studioRequest({
				jobs: [
					workspaceJob({ displayName: "a", packageName: "@scope/a" }),
					workspaceJob({ displayName: "b", packageName: "@scope/b" }),
				],
			}),
		);

		expect(rawResults).toHaveLength(2);
		expect(rawResults.map((raw) => raw.entry.gameOutput)).toStrictEqual(["5", "7"]);
	});

	it("should report a bailed workspace run with the entries it did return", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();

		const backend = backendReplying(fileSystem, {
			rawJestOutput: JSON.stringify({
				bailed: true,
				entries: [{ gameOutput: "5", jestOutput: successResult(), jobIndex: 0 }],
			}),
		});

		const { bailed: didBail, rawResults } = await backend.runTestsAsync(
			studioRequest({
				jobs: [
					workspaceJob({ displayName: "a", packageName: "@scope/a" }),
					workspaceJob({ displayName: "b", packageName: "@scope/b" }),
					workspaceJob({ displayName: "c", packageName: "@scope/c" }),
				],
			}),
		);

		expect(rawResults.map((raw) => [raw.jobIndex, raw.entry.gameOutput])).toStrictEqual([
			[0, "5"],
		]);
		expect(didBail).toBeTrue();
	});

	it("should construct with default seams", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		const backend = new StudioCliBackend({
			acquireSignInGateAsync: immediateGateAsync,
			childProcess: fromAny({}),
			fileSystem,
			platform: "linux",
		});

		expect(backend.kind).toBe("studio-cli");
	});

	it("should resolve the studioPath override through the default discover seam", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		volume.fromJSON({ "C:/seeded/RobloxStudioBeta.exe": "binary" });
		let launchedPath = "";
		const { launch } = replyWith({
			fileSystem,
			onLaunch: (request) => {
				launchedPath = request.studioPath;
			},
			reply: {},
		});
		const backend = localBackend({
			childProcess: fromAny({}),
			fileSystem,
			installPluginAsync: installed(),
			launch,
			studioPath: "C:/seeded/RobloxStudioBeta.exe",
		});

		await backend.runTestsAsync(singleJob);

		expect(launchedPath).toBe("C:/seeded/RobloxStudioBeta.exe");
	});

	it("should discover Studio for its platform through the default discover seam", async ({
		expect,
	}) => {
		expect.assertions(1);

		const studioPath = "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio";
		const { fileSystem } = createMemoryFileSystem({ [studioPath]: "binary" });
		let launchedPath = "";
		const { launch } = replyWith({
			fileSystem,
			onLaunch: (request) => {
				launchedPath = request.studioPath;
			},
		});
		const backend = localBackend({
			childProcess: fromAny({}),
			fileSystem,
			installPluginAsync: installed(),
			launch,
			platform: "darwin",
		});

		await backend.runTestsAsync(singleJob);

		expect(launchedPath).toBe(studioPath);
	});

	it("should build the managed plugin through the backend's own child process by default", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { fileSystem } = createMemoryFileSystem();
		const { bootstrap, launch } = captureBootstrap(fileSystem);
		const backend = backendBuildingPlugin(fileSystem, { launch });

		await backend.runTestsAsync(singleJob);

		const [pluginFile] = fileSystem.readdirSync("/local/Roblox/Plugins");

		expect(pluginFile).toMatch(/^JestRobloxRunner\.cli-.+\.rbxm$/);
		expect(bootstrap()).toContain(
			`"pluginKey":"${pluginFile!.slice("JestRobloxRunner.cli-".length, -".rbxm".length)}"`,
		);
	});

	it("should install the managed plugin into the configured plugins folder by default", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		const backend = backendBuildingPlugin(fileSystem, {
			launch: replyWith({ fileSystem, reply: {} }).launch,
			pluginsDirectory: "D:/Studio/Plugins",
		});

		await backend.runTestsAsync(singleJob);

		expect(fileSystem.readdirSync("D:/Studio/Plugins")).toStrictEqual([
			expect.stringMatching(/^JestRobloxRunner\.cli-.+\.rbxm$/),
		]);
	});

	it("should list the installed plugins when no copy with the requested key answers", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		const rawJestOutput = JSON.stringify({ err: `${PLUGIN_KEY_MISMATCH}.`, success: false });
		const backend = backendBuildingPlugin(fileSystem, {
			launch: replyWith({ fileSystem, reply: { rawJestOutput } }).launch,
			pluginsDirectory: "D:/Studio/Plugins",
		});

		await expect(backend.runTestsAsync(singleJob)).rejects.toThrow(
			/^Studio plugin key mismatch\. .+ holds the plugin asked for\. .+: g2-\S+ \(-?\d+ s old\)\./,
		);
	});

	it("should start Studio in JEST_ROBLOX_STUDIO_HOME on macOS", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		let launchedEnvironment: NodeJS.ProcessEnv = {};
		const { launch } = replyWith({
			fileSystem,
			onLaunch: (request) => {
				launchedEnvironment = request.environment;
			},
		});

		await makeBackend({
			extra: {
				environment: { JEST_ROBLOX_STUDIO_HOME: "/studio-home", PATH: "/bin" },
				platform: "darwin",
			},
			fileSystem,
			launch,
		}).runTestsAsync(singleJob);

		expect(launchedEnvironment).toStrictEqual({
			CFFIXED_USER_HOME: "/studio-home",
			JEST_ROBLOX_STUDIO_HOME: "/studio-home",
			PATH: "/bin",
		});
	});

	it("should start Studio with the inherited environment when JEST_ROBLOX_STUDIO_HOME is unset", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();
		let launchedEnvironment: NodeJS.ProcessEnv = {};
		const { launch } = replyWith({
			fileSystem,
			onLaunch: (request) => {
				launchedEnvironment = request.environment;
			},
		});

		await makeBackend({
			extra: { environment: { PATH: "/bin" }, platform: "darwin" },
			fileSystem,
			launch,
		}).runTestsAsync(singleJob);

		expect(launchedEnvironment).toStrictEqual({ PATH: "/bin" });
	});

	it("should reject JEST_ROBLOX_STUDIO_HOME off macOS", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createMemoryFileSystem();

		expect(() => {
			return makeBackend({
				extra: {
					environment: { JEST_ROBLOX_STUDIO_HOME: "/studio-home" },
					platform: "win32",
				},
				fileSystem,
				launch: replyWith({ fileSystem }).launch,
			});
		}).toThrowWithMessage(Error, "JEST_ROBLOX_STUDIO_HOME is supported on macOS only.");
	});

	it("should fall back to JEST_ROBLOX_STUDIO_PATH when no override is given", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		vi.stubEnv("JEST_ROBLOX_STUDIO_PATH", "C:/from-env/RobloxStudioBeta.exe");
		volume.fromJSON({ "C:/from-env/RobloxStudioBeta.exe": "binary" });
		let launchedPath = "";
		const { launch } = replyWith({
			fileSystem,
			onLaunch: (request) => {
				launchedPath = request.studioPath;
			},
			reply: {},
		});
		const backend = localBackend({
			childProcess: fromAny({}),
			fileSystem,
			installPluginAsync: installed(),
			launch,
		});

		await backend.runTestsAsync(singleJob);

		expect(launchedPath).toBe("C:/from-env/RobloxStudioBeta.exe");
	});

	describe("early-ended run mode", () => {
		async function startEarlyEndAsync({
			extra = {},
			onTestFinished,
			timeout = 300_000,
		}: {
			extra?: Parameters<typeof makeBackend>[0]["extra"];
			onTestFinished: TestContext["onTestFinished"];
			timeout?: number;
		}) {
			const { fileSystem } = createMemoryFileSystem();
			useResultDeadlineTimers(onTestFinished);
			const studio = earlyEndStudio(fileSystem);
			const settled = makeBackend({ extra, fileSystem, launch: studio.launch }).runTestsAsync(
				timed(singleJob, timeout),
			);
			await vi.advanceTimersByTimeAsync(0);
			return { fileSystem, settled, studio };
		}

		function returnNil(studio: ReturnType<typeof earlyEndStudio>): MockWebSocket {
			const bootstrap = studio.connect();
			studio.send(bootstrap, "nilReturn");
			return bootstrap;
		}

		function readyPlugin(studio: ReturnType<typeof earlyEndStudio>): MockWebSocket {
			const plugin = studio.connect();
			studio.send(plugin, "pluginReady");
			return plugin;
		}

		it("should run with the result the plugin sends over the side channel after a nil return", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { settled, studio } = await startEarlyEndAsync({ onTestFinished });
			returnNil(studio);
			const plugin = readyPlugin(studio);
			studio.sendResult(plugin, {
				entries: [{ jestOutput: successResult({ numPassedTests: 7 }) }],
			});
			const { rawResults } = await settled;

			expect(rawResults[0]!.entry.jestOutput).toContain('"numPassedTests":7');
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should start the run timeout again when the nil return reaches a waiting plugin", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled: run, studio } = await startEarlyEndAsync({
				onTestFinished,
				timeout: 40,
			});
			const settled = run.catch((err) => err);
			const plugin = readyPlugin(studio);
			await vi.advanceTimersByTimeAsync(39);
			returnNil(studio);
			await vi.advanceTimersByTimeAsync(39);
			studio.sendResult(plugin);

			await expect(settled).resolves.toHaveProperty("rawResults.length", 1);
		});

		it("should name the early-end race when no plugin answers after a nil return", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			const { settled: run, studio } = await startEarlyEndAsync({
				onTestFinished,
				timeout: 600_000,
			});
			const settled = run.catch((err) => err);
			returnNil(studio);
			await vi.advanceTimersByTimeAsync(30_000);
			const caught = await settled;

			assert(caught instanceof Error);

			expect(caught.message).toMatch(/ExecuteRunModeAsync ended the test session early/);
			expect(caught.message).not.toMatch(/Install or update/);
			expect(studio.process.kill).toHaveBeenCalledExactlyOnceWith();
		});

		it("should name the plugin key no copy answered for after a nil return", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled: run, studio } = await startEarlyEndAsync({
				onTestFinished,
				timeout: 600_000,
			});
			const settled = run.catch((err) => err);
			returnNil(studio);
			await vi.advanceTimersByTimeAsync(30_000);
			const caught = await settled;

			assert(caught instanceof Error);

			expect(caught.message).toContain(`plugin ${PLUGIN_KEY}`);
		});

		it("should name no plugin key after a nil return when none was installed", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled: run, studio } = await startEarlyEndAsync({
				extra: { installPluginAsync: async () => {} },
				onTestFinished,
				timeout: 600_000,
			});
			const settled = run.catch((err) => err);
			returnNil(studio);
			await vi.advanceTimersByTimeAsync(30_000);
			const caught = await settled;

			assert(caught instanceof Error);

			expect(caught.message).not.toContain("No copy of the Studio plugin");
		});

		it("should keep the run going while a plugin that took the relay runs the suite", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled, studio } = await startEarlyEndAsync({
				onTestFinished,
				timeout: 600_000,
			});
			returnNil(studio);
			const plugin = readyPlugin(studio);
			await vi.advanceTimersByTimeAsync(60_000);
			studio.sendResult(plugin);

			await expect(settled).resolves.toHaveProperty("rawResults.length", 1);
		});

		it("should use the first result for a request and ignore a second", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled, studio } = await startEarlyEndAsync({ onTestFinished });
			const bootstrap = returnNil(studio);
			const plugin = readyPlugin(studio);
			studio.sendResult(plugin, {
				entries: [{ jestOutput: successResult({ numPassedTests: 1 }) }],
			});
			studio.sendResult(bootstrap, {
				entries: [{ jestOutput: successResult({ numPassedTests: 2 }) }],
			});
			const { rawResults } = await settled;

			expect(rawResults[0]!.entry.jestOutput).toContain('"numPassedTests":1');
		});

		it("should ignore a side-channel result from a copy with another plugin key", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled, studio } = await startEarlyEndAsync({ onTestFinished });
			returnNil(studio);
			const stale = readyPlugin(studio);
			const plugin = readyPlugin(studio);
			studio.sendResult(stale, {
				pluginKey: "g2-1.0.0-00000000",
				rawJestOutput: JSON.stringify({
					err: "Studio plugin key mismatch",
					success: false,
				}),
			});
			studio.sendResult(plugin, {
				entries: [{ jestOutput: successResult({ numPassedTests: 3 }) }],
				pluginKey: PLUGIN_KEY,
			});
			const { rawResults } = await settled;

			expect(rawResults[0]!.entry.jestOutput).toContain('"numPassedTests":3');
		});

		it("should take a keyed side-channel result when the run asked for no key", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled, studio } = await startEarlyEndAsync({
				extra: { installPluginAsync: async () => {} },
				onTestFinished,
			});
			returnNil(studio);
			const plugin = readyPlugin(studio);
			studio.sendResult(plugin, { pluginKey: PLUGIN_KEY });

			await expect(settled).resolves.toHaveProperty("rawResults.length", 1);
		});

		it("should relay the nil return to a plugin socket that connects after it", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { fileSystem, settled, studio } = await startEarlyEndAsync({ onTestFinished });
			returnNil(studio);
			const plugin = readyPlugin(studio);
			const sent = plugin.send.mock.calls.map(([data]) => data);
			studio.sendResult(plugin);
			await settled;

			expect(sent).toStrictEqual([relayFrame(readRequestId(fileSystem, studio.args()))]);
		});

		it("should relay the nil return to a plugin socket that connected before it", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { fileSystem, settled, studio } = await startEarlyEndAsync({ onTestFinished });
			const plugin = readyPlugin(studio);
			const sentBefore = plugin.send.mock.calls.length;
			returnNil(studio);
			const sent = plugin.send.mock.calls.map(([data]) => data);
			studio.sendResult(plugin);
			await settled;

			expect(sentBefore).toBe(0);
			expect(sent).toStrictEqual([relayFrame(readRequestId(fileSystem, studio.args()))]);
		});

		it("should drop the plugin wait when a result settles the run before any plugin takes the relay", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled, studio } = await startEarlyEndAsync({ onTestFinished });
			const bootstrap = returnNil(studio);
			studio.sendResult(bootstrap);
			await settled;

			expect(vi.getTimerCount()).toBe(0);
		});

		it("should reject an old-protocol plugin result on the side channel with the mismatch error", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { settled, studio } = await startEarlyEndAsync({ onTestFinished });
			returnNil(studio);
			const plugin = readyPlugin(studio);
			studio.sendResult(plugin, { protocolVersion: 9 });

			await expect(settled).rejects.toThrow(
				/protocol version mismatch \(plugin reported v9, CLI expects v13\)/,
			);
		});
	});

	describe("coverage", () => {
		function coverageJob(): ConfiguredJob {
			return job("", {
				collectCoverage: true,
				placeFile: ".jest-roblox/coverage/game.rbxl",
			});
		}

		it("should carry the runtime coverage data through to the rawResult entry", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			const coverageData = { "ReplicatedStorage/mod": { f: {}, s: { "1": 1 } } };
			const jestOutput = successResult({ runner: { coverage: coverageData } });
			const backend = backendReplying(fileSystem, { entries: [{ jestOutput }] });

			const { rawResults } = await backend.runTestsAsync(
				studioRequest({ jobs: [coverageJob()] }),
			);

			expect(rawResults[0]!.entry.jestOutput).toBe(jestOutput);
		});
	});

	describe("graceful shutdown", () => {
		it("should, by default, kill on lock release rather than instant-kill", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();

			const { launch, process } = replyWith({ fileSystem });

			await makeBackend({ fileSystem, launch }).runTestsAsync(singleJob);

			expect(process.killOnLockRelease).toHaveBeenCalledExactlyOnceWith(15_000);
			expect(process.kill).not.toHaveBeenCalled();
		});

		it("should pass the configured grace cap to the lock-release watch", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			const { launch, process } = replyWith({ fileSystem });

			await makeBackend({
				extra: { gracefulShutdownTimeout: 9999 },
				fileSystem,
				launch,
			}).runTestsAsync(singleJob);

			expect(process.killOnLockRelease).toHaveBeenCalledWith(9999);
		});

		it("should let the background watch own teardown when a post-result check throws", async ({
			expect,
		}) => {
			expect.assertions(3);

			const { fileSystem } = createMemoryFileSystem();

			const { launch, process } = replyWith({ fileSystem, reply: { protocolVersion: 2 } });

			await expect(
				makeBackend({ fileSystem, launch }).runTestsAsync(singleJob),
			).rejects.toThrow(/protocol.*mismatch/i);
			expect(process.killOnLockRelease).toHaveBeenCalledExactlyOnceWith(15_000);
			expect(process.kill).not.toHaveBeenCalled();
		});
	});

	describe("default launcher (spawnStudio)", () => {
		class FakeChild extends EventEmitter {
			public readonly pid = 4321;
			public readonly unref = vi.fn<ChildProcess["unref"]>();
		}

		function stubSpawn() {
			const child = new FakeChild();
			const killGroup = vi.fn<(target: string) => void>();
			let capturedArgs: Array<string> = [];
			let capturedFile = "";
			let capturedOptions: {
				env?: Record<string, string | undefined>;
				stdio?: string;
				windowsHide?: boolean;
			} = {};
			const childProcess: ChildProcessRunner = fromAny({
				execFileSync: (...[file, args]: [string, Array<string>]) => {
					if (file === "/bin/ps") {
						return "4321 1 4321 S C:/Studio/RobloxStudioBeta.exe\n";
					}

					killGroup(args[2]!);
					return "";
				},
				spawn: (
					...[file, args, options]: [
						string,
						Array<string>,
						{
							env?: Record<string, string | undefined>;
							stdio?: string;
							windowsHide?: boolean;
						},
					]
				) => {
					capturedFile = file;
					capturedOptions = options;
					capturedArgs = args;
					return child;
				},
			});
			return {
				args: () => capturedArgs,
				child,
				childProcess,
				killGroup,
				request: () => ({ file: capturedFile, options: capturedOptions }),
			};
		}

		function backendWithDefaultLaunch({
			childProcess,
			extra = {},
			fileSystem,
		}: {
			readonly childProcess: ChildProcessRunner;
			readonly extra?: Partial<StudioCliOptions>;
			readonly fileSystem: FileSystem;
		}): StudioCliBackend {
			return localBackend({
				childProcess,
				discover: () => "C:/Studio/RobloxStudioBeta.exe",
				fileSystem,
				installPluginAsync: installed(),
				platform: "linux",
				...extra,
			});
		}

		const lockPath = `${path.resolve("/repo", "game.rbxl")}.lock`;

		async function replyOverServerAsync({
			args,
			fileSystem,
		}: {
			readonly args: () => Array<string>;
			readonly fileSystem: FileSystem;
		}): Promise<void> {
			await vi.advanceTimersByTimeAsync(0);
			const server = getLastCreatedServer()!;
			const socket = new MockWebSocket();
			server.emit("connection", socket);
			socket.emit("message", Buffer.from(resultFrame(readRequestId(fileSystem, args()), {})));
		}

		async function settledSpawnAsync(spawned: () => boolean): Promise<void> {
			for (let turn = 0; turn < SERVER_TURNS; turn += 1) {
				if (spawned()) {
					return;
				}

				await Promise.resolve();
			}

			throw new Error("the backend never spawned Studio");
		}

		function useLockPollTimers(onTestFinished: TestContext["onTestFinished"]): void {
			vi.useFakeTimers({
				toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"],
			});
			onTestFinished(() => {
				vi.useRealTimers();
			});
		}

		it("should spawn Studio and return its result", async ({ expect, onTestFinished }) => {
			expect.assertions(3);

			const { fileSystem } = createMemoryFileSystem();

			useLockPollTimers(onTestFinished);

			const { args, childProcess, request } = stubSpawn();
			const promise = backendWithDefaultLaunch({
				childProcess,
				extra: { environment: { PATH: "/bin" } },
				fileSystem,
			}).runTestsAsync(singleJob);
			await replyOverServerAsync({ args, fileSystem });
			const { rawResults } = await promise;

			expect(rawResults).toHaveLength(1);
			expect(args()).toContain("RunScript");
			expect(request()).toStrictEqual({
				file: "C:/Studio/RobloxStudioBeta.exe",
				options: {
					detached: true,
					env: { PATH: "/bin" },
					stdio: "ignore",
					windowsHide: true,
				},
			});
		});

		it("should leave the Studio window visible in headed mode", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			useLockPollTimers(onTestFinished);

			const { args, childProcess, request } = stubSpawn();
			const promise = backendWithDefaultLaunch({
				childProcess,
				extra: {
					headed: true,
				},
				fileSystem,
			}).runTestsAsync(singleJob);
			await replyOverServerAsync({ args, fileSystem });
			await promise;

			expect(request().options.windowsHide).toBeFalse();
		});

		it("should launch through the hidden desktop helper when asked", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			useLockPollTimers(onTestFinished);

			const { childProcess, request } = stubSpawn();
			const promise = backendWithDefaultLaunch({
				childProcess,
				extra: { hiddenDesktop: true, platform: "win32" },
				fileSystem,
			}).runTestsAsync(singleJob);
			await replyOverServerAsync({
				args: () => {
					const commandLine =
						request().options.env!["JEST_ROBLOX_HIDDEN_DESKTOP_COMMAND_LINE"]!;
					return [
						"--runScriptFile",
						/--runScriptFile "?([^"]+?)"?(?: |$)/u.exec(commandLine)![1]!,
					];
				},
				fileSystem,
			});
			await promise;

			expect(request().file).toBe("pwsh");
		});

		it("should spawn Studio directly on Windows when hiddenDesktop is off", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			useLockPollTimers(onTestFinished);

			const { args, childProcess, request } = stubSpawn();
			const promise = backendWithDefaultLaunch({
				childProcess,
				extra: { hiddenDesktop: false, platform: "win32" },
				fileSystem,
			}).runTestsAsync(singleJob);
			await replyOverServerAsync({ args, fileSystem });
			await promise;

			expect(request().file).toBe("C:/Studio/RobloxStudioBeta.exe");
		});

		it("should launch a bundled macOS Studio through the JXA helper", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();

			useLockPollTimers(onTestFinished);

			const { childProcess, request } = stubSpawn();
			const promise = backendWithDefaultLaunch({
				childProcess,
				extra: {
					discover: () => {
						return "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudioBeta";
					},
					platform: "darwin",
				},
				fileSystem,
			}).runTestsAsync(singleJob);
			await replyOverServerAsync({
				args: () => {
					return type("string[]").assert(
						JSON.parse(request().options.env!["JEST_ROBLOX_MACOS_ARGS"]!),
					);
				},
				fileSystem,
			});
			await promise;

			expect(request().file).toBe("osascript");
			expect(request().options.env!["JEST_ROBLOX_MACOS_BUNDLE"]).toBe(
				"/Applications/RobloxStudio.app",
			);
		});

		it("should spawn an unbundled macOS Studio directly with a warning", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const stderr = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);

			useLockPollTimers(onTestFinished);

			const { args, childProcess, request } = stubSpawn();
			const promise = backendWithDefaultLaunch({
				childProcess,
				extra: { platform: "darwin" },
				fileSystem,
			}).runTestsAsync(singleJob);
			await replyOverServerAsync({ args, fileSystem });
			await promise;

			expect(request().file).toBe("C:/Studio/RobloxStudioBeta.exe");
			expect(stderr).toHaveBeenCalledWith(
				"Warning: Studio is not inside an .app bundle, so it cannot launch hidden.\n",
			);
		});

		it("should clear a stale place lock a killed Studio left behind before launching", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			useLockPollTimers(onTestFinished);

			fileSystem.mkdirSync(path.dirname(lockPath), { recursive: true });
			fileSystem.writeFileSync(lockPath, "stale lock from a killed Studio");

			const { args, childProcess } = stubSpawn();
			const promise = backendWithDefaultLaunch({ childProcess, fileSystem }).runTestsAsync(
				singleJob,
			);
			await replyOverServerAsync({ args, fileSystem });
			await promise;

			expect(fileSystem.existsSync(lockPath)).toBeFalse();
		});

		it("should reject when Studio fails to spawn", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			const { args, child, childProcess } = stubSpawn();
			const promise = backendWithDefaultLaunch({ childProcess, fileSystem }).runTestsAsync(
				singleJob,
			);
			await settledSpawnAsync(() => args().length > 0);
			child.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));

			await expect(promise).rejects.toThrow(/spawn ENOENT/);
		});

		it("should kill Studio and reject when no result arrives before the timeout", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();

			useResultDeadlineTimers(onTestFinished);

			const { childProcess, killGroup } = stubSpawn();

			const settled = backendWithDefaultLaunch({
				childProcess,
				extra: { bootTimeout: 40 },
				fileSystem,
			})
				.runTestsAsync(singleJob)
				.catch((err) => err);
			await vi.runAllTimersAsync();
			const caught = await settled;

			assert(caught instanceof Error);

			expect(caught.message).toMatch(/within 40ms/);
			expect(killGroup).toHaveBeenCalledExactlyOnceWith("-4321");
		});

		it.for([
			{ code: 129, signal: "SIGHUP" },
			{ code: 130, signal: "SIGINT" },
			{ code: 143, signal: "SIGTERM" },
		] as const)(
			"should kill Studio and reject the run on $signal",
			async ({ code, signal }, { expect, onTestFinished }) => {
				expect.assertions(5);

				const { exitCode } = nodeProcess;
				onTestFinished(() => {
					nodeProcess.exitCode = exitCode;
				});

				const { fileSystem } = createMemoryFileSystem();
				useResultDeadlineTimers(onTestFinished);
				const log = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
				const { args, childProcess, killGroup } = stubSpawn();
				const listenersBefore = nodeProcess.listeners(signal);
				const settled = backendWithDefaultLaunch({ childProcess, fileSystem })
					.runTestsAsync(singleJob)
					.catch((err) => err);
				await settledSpawnAsync(() => args().length > 0);
				const listener = nodeProcess
					.listeners(signal)
					.find((entry) => !listenersBefore.includes(entry));
				assert(listener !== undefined);
				listener(signal);

				expect(await settled).toHaveProperty(
					"message",
					`studio-cli: Studio run was interrupted (${signal}).`,
				);
				expect(killGroup).toHaveBeenCalledExactlyOnceWith("-4321");
				expect(log).toHaveBeenCalledWith("studio-cli: Terminated PIDs 4321.\n");
				expect(nodeProcess.listeners(signal)).toStrictEqual(listenersBefore);
				expect(nodeProcess.exitCode).toBe(code);
			},
		);

		it("should wait for a hidden launcher to stop after an interrupt", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { exitCode } = nodeProcess;
			onTestFinished(() => {
				nodeProcess.exitCode = exitCode;
			});
			useResultDeadlineTimers(onTestFinished);
			const { fileSystem } = createMemoryFileSystem();
			const studio = earlyEndStudio(fileSystem);
			const helperStopped = Promise.withResolvers<void>();
			studio.process.kill.mockReturnValue(helperStopped.promise);
			const rejected = vi.fn<(error: unknown) => void>();
			const before = nodeProcess.listeners("SIGTERM");
			const run = makeBackend({ fileSystem, launch: studio.launch })
				.runTestsAsync(singleJob)
				.catch(rejected);
			await vi.advanceTimersByTimeAsync(0);
			const listener = nodeProcess
				.listeners("SIGTERM")
				.find((entry) => !before.includes(entry));
			assert(listener !== undefined);

			listener("SIGTERM");
			await vi.advanceTimersByTimeAsync(0);

			expect(rejected).not.toHaveBeenCalled();

			helperStopped.resolve();
			await run;

			expect(rejected).toHaveBeenCalledExactlyOnceWith(
				new Error("studio-cli: Studio run was interrupted (SIGTERM)."),
			);
		});

		describe("graceful kill on lock release", () => {
			it("should kill the instant Studio releases the place lock", async ({
				expect,
				onTestFinished,
			}) => {
				expect.assertions(2);

				const { fileSystem } = createMemoryFileSystem();

				useLockPollTimers(onTestFinished);

				const { args, childProcess, killGroup } = stubSpawn();
				const promise = backendWithDefaultLaunch({
					childProcess,
					fileSystem,
				}).runTestsAsync(singleJob);
				await replyOverServerAsync({ args, fileSystem });
				await promise;

				fileSystem.mkdirSync(path.dirname(lockPath), { recursive: true });
				fileSystem.writeFileSync(lockPath, "held by a closing Studio");
				await vi.advanceTimersByTimeAsync(1000);

				expect(killGroup).not.toHaveBeenCalled();

				fileSystem.rmSync(lockPath);
				await vi.advanceTimersByTimeAsync(1000);

				expect(killGroup).toHaveBeenCalledExactlyOnceWith("-4321");
			});

			it("should hard-kill after the grace cap when the lock is never released", async ({
				expect,
				onTestFinished,
			}) => {
				expect.assertions(2);

				const { fileSystem } = createMemoryFileSystem();

				useLockPollTimers(onTestFinished);

				const { args, childProcess, killGroup } = stubSpawn();
				const promise = backendWithDefaultLaunch({
					childProcess,
					extra: {
						gracefulShutdownTimeout: 5000,
					},
					fileSystem,
				}).runTestsAsync(singleJob);
				await replyOverServerAsync({ args, fileSystem });
				await promise;

				fileSystem.mkdirSync(path.dirname(lockPath), { recursive: true });
				fileSystem.writeFileSync(lockPath, "never released");
				await vi.advanceTimersByTimeAsync(4000);

				expect(killGroup).not.toHaveBeenCalled();

				await vi.advanceTimersByTimeAsync(1000);

				expect(killGroup).toHaveBeenCalledExactlyOnceWith("-4321");
			});
		});
	});
});
