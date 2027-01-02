import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";

import { Buffer } from "node:buffer";
import process from "node:process";
import { describe, it, type TestContext, vi } from "vitest";
import type { WebSocketServer } from "ws";

import { MockWebSocketServer } from "#test/helpers/unit/mock-web-socket-server.ts";
import { MockWebSocket } from "#test/helpers/unit/mock-web-socket.ts";
import { projectJob } from "#test/helpers/unit/project-job.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import { LuauScriptError } from "../../../../jest-output/luau-script-error.ts";
import type { ProjectJob } from "../../../interface.ts";
import type { ManagedPluginInstall } from "../../plugin/runner-plugin.ts";
import type { StudioCliProcess } from "../cli-types.ts";
import { buildBackendResult, serverPortAsync, waitForResultAsync } from "./result-wait.ts";

const JOB: ProjectJob = projectJob({
	config: { ...createResolvedConfig(), backend: "studio-cli", rootDir: "/repo" },
	displayName: "alpha",
	testFiles: ["alpha/test.spec.ts"],
});

const JEST_OUTPUT = JSON.stringify({
	entries: [{ jestOutput: JSON.stringify({ success: true }), jobIndex: 0 }],
});

function result(fields: {
	pluginVersion?: string;
	protocolVersion?: number;
}): Parameters<typeof buildBackendResult>[0] {
	return { jestOutput: JEST_OUTPUT, requestId: "request-1", type: "results", ...fields };
}

function readResult(
	message: Parameters<typeof buildBackendResult>[0],
	manualPlugins: Array<string> = [],
) {
	return buildBackendResult(message, {
		jobs: [JOB],
		plugin: { key: "g2-key", manualPlugins },
		timing: { executionMs: 5 },
	});
}

function pendingServer(boundPort: number | undefined): WebSocketServer {
	const server = new MockWebSocketServer({ port: 0 });
	const state = { listening: false };
	vi.spyOn(server, "address").mockImplementation(() => {
		if (boundPort !== undefined && state.listening) {
			return { port: boundPort };
		}

		return fromAny(null);
	});
	queueMicrotask(() => {
		state.listening = true;
		server.emit("listening");
	});
	return fromPartial(server);
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function startWait({
	studioLog,
	updateStep,
}: Pick<StudioCliProcess, "updateStep"> & { studioLog?: string } = {}) {
	const { fileSystem } = createMemoryFileSystem(
		studioLog === undefined
			? {}
			: { "/logs/0.1_Studio_A_last.log": `/repo/bootstrap.luau\n${studioLog}` },
	);
	const server = new MockWebSocketServer({ port: 0 });
	const exits: Array<() => void> = [];
	const studioExits: Array<() => void> = [];
	const child = {
		kill: vi.fn<() => void>(),
		killOnLockRelease: vi.fn<(graceCapMs: number) => void>(),
		onError: vi.fn<StudioCliProcess["onError"]>(),
		onExit: (listener) => {
			exits.push(listener);
		},
		onStudioExit: (listener) => {
			studioExits.push(listener);
		},
		updateStep,
	} satisfies StudioCliProcess;
	const waiting = waitForResultAsync({
		child,
		deadline: {
			bootTimeout: 60_000,
			onStarted: vi.fn<() => void>(),
			outputFile: "/repo/output.log",
			studioLog: {
				directory: "/logs",
				launchedAtMs: 0,
				runScriptFile: "/repo/bootstrap.luau",
			},
			timeout: 60_000,
		},
		fileSystem,
		pluginKey: undefined,
		requestId: "request-1",
		server: fromPartial(server),
	});
	const socket = new MockWebSocket();
	server.emit("connection", socket);
	return {
		exit: () => {
			for (const listener of [...studioExits, ...exits]) {
				listener();
			}
		},
		exitStudio: () => {
			for (const listener of studioExits) {
				listener();
			}
		},
		reply: () => {
			socket.emit("message", Buffer.from(JSON.stringify(result({ protocolVersion: 13 }))));
		},
		waiting,
	};
}

describe("result-wait", () => {
	describe(buildBackendResult, () => {
		it("should pair the decoded entries with the jobs and keep the timing", ({ expect }) => {
			expect.assertions(2);

			const backendResult = readResult(result({ protocolVersion: 13 }));

			expect(backendResult.rawResults).toHaveLength(1);
			expect(backendResult.timing).toStrictEqual({ executionMs: 5 });
		});

		it("should surface a version-mismatch error when the plugin omits the protocolVersion echo", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => readResult(result({}))).toThrowWithMessage(
				Error,
				"studio-cli: jest-roblox Studio plugin protocol version mismatch " +
					"(plugin reported no version, CLI expects v13). " +
					"Update the jest-roblox Studio plugin to match this CLI version.",
			);
		});

		it("should surface a version-mismatch error when the plugin echoes a different protocolVersion", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => readResult(result({ protocolVersion: 2 }))).toThrowWithMessage(
				Error,
				"studio-cli: jest-roblox Studio plugin protocol version mismatch " +
					"(plugin reported v2, CLI expects v13). " +
					"Update the jest-roblox Studio plugin to match this CLI version.",
			);
		});

		it("should name the release the answering plugin came from", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return readResult(result({ pluginVersion: "0.3.18", protocolVersion: 5 }));
			}).toThrowWithMessage(
				Error,
				"studio-cli: jest-roblox Studio plugin protocol version mismatch " +
					"(plugin from jest-roblox 0.3.18 reported v5, CLI expects v13). " +
					"Update the jest-roblox Studio plugin to match this CLI version.",
			);
		});

		it("should name the manual plugins that can answer in place of the managed one", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				return readResult(result({ pluginVersion: "0.3.18", protocolVersion: 5 }), [
					"JestRobloxRunner.rbxm",
					"jest-old.rbxm",
				]);
			}).toThrowWithMessage(
				Error,
				"studio-cli: jest-roblox Studio plugin protocol version mismatch " +
					"(plugin from jest-roblox 0.3.18 reported v5, CLI expects v13). " +
					"Remove or update these copies in the Studio plugins folder: " +
					"JestRobloxRunner.rbxm, jest-old.rbxm.",
			);
		});
	});

	describe("plugin key mismatch", () => {
		const mismatch = "Studio plugin key mismatch: no copy with that key answered.";

		function readFailure(
			err: string,
			folder: Pick<ManagedPluginInstall, "describeFolder"> = {},
		) {
			return buildBackendResult(
				{
					...result({ protocolVersion: 13 }),
					jestOutput: JSON.stringify({ err, success: false }),
				},
				{
					jobs: [JOB],
					plugin: { key: "g2-key", manualPlugins: [], ...folder },
					timing: { executionMs: 5 },
				},
			);
		}

		it("should add what the plugins folder holds", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return readFailure(mismatch, { describeFolder: () => "Folder facts." });
			}).toThrowWithMessage(LuauScriptError, `${mismatch} Folder facts.`);
		});

		it("should keep the message when the run knows no plugins folder", ({ expect }) => {
			expect.assertions(1);

			expect(() => readFailure(mismatch)).toThrowWithMessage(LuauScriptError, mismatch);
		});

		it("should add no folder facts to another failure", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return readFailure("Runner threw", { describeFolder: () => "Folder facts." });
			}).toThrowWithMessage(LuauScriptError, "Runner threw");
		});
	});

	describe(serverPortAsync, () => {
		it("should wait for `listening` and read the assigned ephemeral port", async ({
			expect,
		}) => {
			expect.assertions(1);

			await expect(serverPortAsync(pendingServer(54_321))).resolves.toBe(54_321);
		});

		it("should throw when the result server never reports a bound port", async ({ expect }) => {
			expect.assertions(1);

			await expect(serverPortAsync(pendingServer(undefined))).rejects.toThrow(
				/failed to bind a port/,
			);
		});
	});

	describe(waitForResultAsync, () => {
		it("should resolve with the result for its own request only", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const server = new MockWebSocketServer({ port: 0 });
			const child = {
				kill: vi.fn<() => void>(),
				killOnLockRelease: vi.fn<(graceCapMs: number) => void>(),
				onError: vi.fn<StudioCliProcess["onError"]>(),
				onExit: vi.fn<StudioCliProcess["onExit"]>(),
			} satisfies StudioCliProcess;
			const waiting = waitForResultAsync({
				child,
				deadline: {
					bootTimeout: 0,
					onStarted: vi.fn<() => void>(),
					outputFile: "/repo/output.log",
					studioLog: {
						directory: undefined,
						launchedAtMs: 0,
						runScriptFile: "/repo/bootstrap.luau",
					},
					timeout: 0,
				},
				fileSystem,
				pluginKey: undefined,
				requestId: "request-1",
				server: fromPartial(server),
			});
			const socket = new MockWebSocket();
			server.emit("connection", socket);
			for (const frame of [
				"not json",
				JSON.stringify({ ...result({}), requestId: "request-2" }),
				JSON.stringify(result({ protocolVersion: 13 })),
			]) {
				socket.emit("message", Buffer.from(frame));
			}

			await expect(waiting).resolves.toStrictEqual(result({ protocolVersion: 13 }));
		});

		it("should fail once Studio exits without a result", async ({ expect, onTestFinished }) => {
			expect.assertions(1);

			useFakeTimers(onTestFinished);
			const { exit, waiting } = startWait();
			exit();
			vi.advanceTimersByTime(2000);

			await expect(waiting).rejects.toThrow(
				/^studio-cli: Studio exited before it sent a result\.\n {2}Studio log: \/repo\/output\.log$/u,
			);
		});

		it("should take a result that arrives in the grace after the exit", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useFakeTimers(onTestFinished);
			const { exit, reply, waiting } = startWait();
			exit();
			vi.advanceTimersByTime(1999);
			reply();

			await expect(waiting).resolves.toStrictEqual(result({ protocolVersion: 13 }));
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should keep waiting through an exit to install an update", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useFakeTimers(onTestFinished);
			const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
			onTestFinished(() => {
				stderr.mockRestore();
			});
			const { exitStudio, reply, waiting } = startWait({
				studioLog: "About to exit application due to update.",
			});
			exitStudio();
			vi.advanceTimersByTime(30_000);
			reply();

			await expect(waiting).resolves.toMatchObject({ type: "results" });
			expect(stderr).toHaveBeenCalledExactlyOnceWith(
				"studio-cli: Studio exited to install an update; waiting for the updated Studio to run the tests.\n",
			);
		});

		it("should wait past the boot timeout while the installer of an update runs", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			useFakeTimers(onTestFinished);
			vi.spyOn(process.stderr, "write").mockReturnValue(true);
			const { exitStudio, reply, waiting } = startWait({
				studioLog: "About to exit application due to update.",
				updateStep: vi.fn<() => string | undefined>(),
			});
			vi.advanceTimersByTime(1000);
			exitStudio();
			vi.advanceTimersByTime(179_999);
			reply();

			await expect(waiting).resolves.toMatchObject({ type: "results" });
		});

		it("should ignore an exit after the result", async ({ expect, onTestFinished }) => {
			expect.assertions(2);

			useFakeTimers(onTestFinished);
			const { exit, reply, waiting } = startWait();
			reply();
			exit();

			await expect(waiting).resolves.toStrictEqual(result({ protocolVersion: 13 }));
			expect(vi.getTimerCount()).toBe(0);
		});
	});
});
