import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import nodeProcess from "node:process";
import { describe, it, vi } from "vitest";

import { MockWebSocketServer } from "#test/helpers/unit/mock-web-socket-server.ts";
import { MockWebSocket } from "#test/helpers/unit/mock-web-socket.ts";
import { FakeHelper } from "#test/helpers/unit/spec-fake-helper.ts";
import type { ChildProcessRunner } from "../../../../process/child-process.ts";
import type { StudioCliLaunchRequest, StudioCliProcess } from "../cli-types.ts";
import {
	hardTeardown,
	launchStudioProcess,
	resolveHiddenDesktop,
	startGracefulTeardown,
} from "./process.ts";

function fakeProcess() {
	return {
		kill: vi.fn<() => void>(),
		killOnLockRelease: vi.fn<(graceCapMs: number) => void>(),
		onError: vi.fn<StudioCliProcess["onError"]>(),
		onExit: vi.fn<StudioCliProcess["onExit"]>(),
	};
}

function serverWithClient() {
	const server = new MockWebSocketServer({ port: 0 });
	const client = new MockWebSocket();
	server.emit("connection", client);
	return { client, server };
}

describe("process", () => {
	describe(resolveHiddenDesktop, () => {
		it.for([
			["win32", undefined, true],
			["darwin", undefined, true],
			["linux", undefined, false],
			["win32", true, true],
			["darwin", true, true],
			["win32", false, false],
			["darwin", false, false],
		] as const)(
			"should resolve hiddenDesktop on %s from %j to %j",
			([platform, hiddenDesktop, expected], { expect }) => {
				expect.assertions(2);

				const stderr = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);

				expect(resolveHiddenDesktop({ hiddenDesktop, platform })).toBe(expected);
				expect(stderr).not.toHaveBeenCalledWith(expect.stringContaining("hiddenDesktop"));
			},
		);

		it("should ignore an explicit hiddenDesktop with a warning on Linux", ({ expect }) => {
			expect.assertions(2);

			const stderr = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);

			expect(resolveHiddenDesktop({ hiddenDesktop: true, platform: "linux" })).toBeFalse();
			expect(stderr).toHaveBeenCalledWith(
				"Warning: hiddenDesktop is Windows and macOS only; ignoring it.\n",
			);
		});

		it("should let headed win over hiddenDesktop", ({ expect }) => {
			expect.assertions(1);

			expect(
				resolveHiddenDesktop({ headed: true, hiddenDesktop: true, platform: "win32" }),
			).toBeFalse();
		});
	});

	describe(hardTeardown, () => {
		it("should kill Studio and close the result server", ({ expect }) => {
			expect.assertions(3);

			const child = fakeProcess();
			const { client, server } = serverWithClient();
			void hardTeardown(child, fromAny(server));

			expect(child.kill).toHaveBeenCalledOnce();
			expect(client.terminate).toHaveBeenCalledOnce();
			expect(server.close).toHaveBeenCalledOnce();
		});

		it("should close the result server when Studio never launched", ({ expect }) => {
			expect.assertions(1);

			const { server } = serverWithClient();
			void hardTeardown(undefined, fromAny(server));

			expect(server.close).toHaveBeenCalledOnce();
		});
	});

	describe(startGracefulTeardown, () => {
		it("should close the result server and hand the kill to the lock-release watch", ({
			expect,
		}) => {
			expect.assertions(3);

			const child = fakeProcess();
			const { server } = serverWithClient();
			startGracefulTeardown({ child, graceCapMs: 9999, server: fromAny(server) });

			expect(server.close).toHaveBeenCalledOnce();
			expect(child.killOnLockRelease).toHaveBeenCalledExactlyOnceWith(9999);
			expect(child.kill).not.toHaveBeenCalled();
		});
	});

	describe(launchStudioProcess, () => {
		it("should report when the spawned Studio exits", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const child = new EventEmitter();
			const studio = launchStudioProcess({
				args: [],
				childProcess: fromAny<ChildProcessRunner, unknown>({ spawn: () => child }),
				environment: {},
				fileSystem,
				headed: false,
				hiddenDesktop: false,
				outputFile: "/repo/output.log",
				placeFile: "/repo/place.rbxl",
				platform: "linux",
				runScriptFile: "/repo/bootstrap.server.luau",
				studioPath: "/opt/studio",
			});
			const onExit = vi.fn<() => void>();
			studio.onExit(onExit);
			child.emit("exit", 0, null);

			expect(onExit).toHaveBeenCalledOnce();
			expect(studio.onStudioExit).toBeUndefined();
		});

		it("should spawn Studio directly when it is not hidden", ({ expect }) => {
			expect.assertions(3);

			const { fileSystem } = createMemoryFileSystem();
			const child = Object.assign(new EventEmitter(), {
				exitCode: null,
				pid: 7531,
				signalCode: null,
				unref: vi.fn<ChildProcess["unref"]>(),
			});
			const spawn = vi.fn<(...args: Array<unknown>) => typeof child>(() => child);
			const execFileSync = vi.fn<() => string>(() => "SUCCESS: PID 7532 terminated.\n");
			const request = {
				args: ["--task", "RunScript"],
				childProcess: fromAny<ChildProcessRunner, unknown>({ execFileSync, spawn }),
				environment: {},
				fileSystem,
				headed: true,
				hiddenDesktop: false,
				outputFile: "/repo/output.log",
				placeFile: "/repo/place.rbxl",
				platform: "win32",
				runScriptFile: "/repo/bootstrap.server.luau",
				studioPath: "C:/Studio/RobloxStudioBeta.exe",
			} satisfies StudioCliLaunchRequest;

			const studio = launchStudioProcess(request);
			void studio.kill();
			void studio.kill();

			expect(spawn).toHaveBeenCalledExactlyOnceWith(
				"C:/Studio/RobloxStudioBeta.exe",
				["--task", "RunScript"],
				{ detached: false, env: {}, stdio: "ignore", windowsHide: false },
			);
			expect(execFileSync).toHaveBeenCalledExactlyOnceWith(
				String.raw`C:\Windows\System32\taskkill.exe`,
				["/PID", "7531", "/FI", "IMAGENAME eq RobloxStudioBeta.exe", "/T", "/F"],
				expect.objectContaining({ windowsHide: true }),
			);
			expect(child.unref).toHaveBeenCalledOnce();
		});

		it.for([
			{ name: "hidden", hiddenDesktop: true },
			{ name: "headed", hiddenDesktop: false },
		])(
			"should give the caller's writer the failed stop of a $name Studio",
			({ hiddenDesktop }, { expect, onTestFinished }) => {
				expect.assertions(2);

				vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
				onTestFinished(() => {
					vi.useRealTimers();
				});
				const { fileSystem } = createMemoryFileSystem();
				const helper = Object.assign(new FakeHelper(), {
					pid: 4321,
					unref: vi.fn<ChildProcess["unref"]>(),
				});
				const stderr = vi.spyOn(nodeProcess.stderr, "write").mockReturnValue(true);
				const writeLine = vi.fn<(line: string) => void>();
				const studio = launchStudioProcess({
					args: [],
					childProcess: fromAny<ChildProcessRunner, unknown>({
						execFileSync: vi.fn<() => string>().mockThrow("taskkill failed"),
						spawn: () => helper,
					}),
					environment: {},
					fileSystem,
					headed: !hiddenDesktop,
					hiddenDesktop,
					outputFile: "/repo/output.log",
					placeFile: "/repo/place.rbxl",
					platform: "win32",
					runScriptFile: "/repo/bootstrap.server.luau",
					studioPath: "C:/Studio/RobloxStudioBeta.exe",
					writeLine,
				});
				helper.stdout.emit("data", "4321\n");
				void studio.kill();

				expect(writeLine).toHaveBeenCalledExactlyOnceWith(
					"studio-cli: taskkill failed for Studio PID 4321.",
				);
				expect(stderr).not.toHaveBeenCalled();
			},
		);

		it("should stop the detached group after its Studio leader exits", ({ expect }) => {
			expect.assertions(3);

			const { fileSystem } = createMemoryFileSystem();
			const child = {
				exitCode: 0,
				pid: 7531,
				signalCode: null,
				unref: vi.fn<ChildProcess["unref"]>(),
			};
			const spawn = vi.fn<() => typeof child>(() => child);
			const execFileSync = vi.fn<
				(file: string, args: Array<string>, options: unknown) => string
			>(() => "");
			execFileSync.mockReturnValueOnce(
				"7540 1 7531 S /opt/worker\n8000 1 8000 S /opt/unrelated",
			);
			const studio = launchStudioProcess({
				args: [],
				childProcess: fromAny<ChildProcessRunner, unknown>({ execFileSync, spawn }),
				environment: {},
				fileSystem,
				headed: false,
				hiddenDesktop: false,
				outputFile: "/repo/output.log",
				placeFile: "/repo/place.rbxl",
				platform: "linux",
				runScriptFile: "/repo/bootstrap.server.luau",
				studioPath: "/opt/studio",
			});
			void studio.kill();

			expect(spawn).toHaveBeenCalledExactlyOnceWith("/opt/studio", [], {
				detached: true,
				env: {},
				stdio: "ignore",
				windowsHide: true,
			});
			expect(execFileSync).toHaveBeenNthCalledWith(2, "/bin/kill", ["-KILL", "--", "-7531"], {
				encoding: "utf8",
				stdio: "pipe",
				timeout: 3000,
				windowsHide: true,
			});
			expect(child.unref).toHaveBeenCalledOnce();
		});

		it.for([
			{ exitCode: 0, pid: 7531, signalCode: null },
			{ exitCode: null, pid: 7531, signalCode: "SIGINT" },
			{ exitCode: null, pid: undefined, signalCode: null },
		])("should leave an exited or unstarted Windows child alone", (state, { expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const child = { ...state, unref: vi.fn<ChildProcess["unref"]>() };
			const execFileSync = vi.fn<() => string>();
			const studio = launchStudioProcess({
				args: [],
				childProcess: fromAny<ChildProcessRunner, unknown>({
					execFileSync,
					spawn: () => child,
				}),
				environment: {},
				fileSystem,
				headed: true,
				hiddenDesktop: false,
				outputFile: "/repo/output.log",
				placeFile: "/repo/place.rbxl",
				platform: "win32",
				runScriptFile: "/repo/bootstrap.server.luau",
				studioPath: "C:/Studio/RobloxStudioBeta.exe",
			});
			void studio.kill();

			expect(execFileSync).not.toHaveBeenCalled();
		});
	});
});
