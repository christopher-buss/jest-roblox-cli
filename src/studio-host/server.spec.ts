import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import { duplexPair } from "node:stream";
import { assert, describe, it, type TestContext, vi } from "vitest";

import {
	CLIENT_SCRIPT,
	fakeHostDependencies,
	helloMessage,
	HOST_LOGS,
	launchMessage,
	lineClient,
	RUN_DIRECTORY,
	settleAsync,
	STATE_DIRECTORY,
} from "#test/helpers/unit/studio-host.ts";
import type { StudioHostDependencies } from "./launch.ts";
import { serveStudioHostConnection } from "./server.ts";

const TOKEN = "a".repeat(64);
const HELLO = helloMessage({ token: TOKEN, version: "1.0.0" });
const STUDIO_LOG = path.join(HOST_LOGS, "0.1_Studio_new_last.log");
const CODE_LINE = `QR Create returned error: body=${JSON.stringify({
	code: "42V7DB",
	expirationTime: "2026-12-12T10:05:00.000Z",
	privateKey: "k",
})}`;

function refuseAccess(): never {
	throw Object.assign(new Error("EPERM, Permission denied"), { code: "EPERM" });
}

function connectTo(host: ReturnType<typeof fakeHostDependencies>) {
	const [hostEnd, clientEnd] = duplexPair();
	const openWork = new Set<Promise<void>>();
	serveStudioHostConnection(hostEnd, {
		dependencies: host.dependencies,
		openWork,
		token: TOKEN,
		version: "1.0.0",
	});
	const client = lineClient(clientEnd);
	return {
		...host,
		client,
		clientEnd,
		closed: client.closed,
		openWork,
		received: client.received,
	};
}

function connect(overrides: Partial<StudioHostDependencies> = {}) {
	return connectTo(fakeHostDependencies(overrides));
}

async function launchedAsync(onTestFinished: TestContext["onTestFinished"]) {
	vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const connection = connect();
	connection.client.send(HELLO);
	connection.client.send({ type: "prepare" });
	await settleAsync();
	connection.client.send(launchMessage());
	await settleAsync();
	return connection;
}

describe("server", () => {
	describe(serveStudioHostConnection, () => {
		it("should close a connection that sends no hello within 10 seconds", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			onTestFinished(() => {
				vi.useRealTimers();
			});
			const { closed, received } = connect();
			vi.advanceTimersByTime(9999);
			await settleAsync();

			expect(closed).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);
			await settleAsync();

			expect(received).toStrictEqual([
				{ message: "studio-host: the run sent no hello within 10 seconds.", type: "error" },
			]);
			expect(closed).toHaveBeenCalledOnce();
		});

		it("should keep a greeted connection open past the hello limit", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			onTestFinished(() => {
				vi.useRealTimers();
			});
			const { client, closed, received } = connect();
			client.send(HELLO);
			await settleAsync();
			vi.advanceTimersByTime(10_000);
			await settleAsync();

			expect(received).toStrictEqual([{ type: "ready" }]);
			expect(closed).not.toHaveBeenCalled();
		});

		it("should drop the hello limit when the connection closes", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			onTestFinished(() => {
				vi.useRealTimers();
			});
			const { clientEnd, closed } = connect();
			clientEnd.end();
			await settleAsync();

			expect(closed).toHaveBeenCalledOnce();
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should refuse a wrong token and close", async ({ expect }) => {
			expect.assertions(2);

			const { client, closed, received } = connect();
			client.send({ ...HELLO, token: "b".repeat(64) });
			await settleAsync();

			expect(received).toStrictEqual([
				{
					message: "studio-host: the token does not match the host's token file.",
					type: "error",
				},
			]);
			expect(closed).toHaveBeenCalledOnce();
		});

		it("should greet a run of another version with the same protocol", async ({ expect }) => {
			expect.assertions(1);

			const { client, received } = connect();
			client.send({ ...HELLO, version: "2.0.0" });
			await settleAsync();

			expect(received).toStrictEqual([{ type: "ready" }]);
		});

		it("should refuse another protocol, name both versions and close", async ({ expect }) => {
			expect.assertions(2);

			const { client, closed, received } = connect();
			client.send({ ...HELLO, protocol: HELLO.protocol + 1, version: "2.0.0" });
			await settleAsync();

			expect(received).toStrictEqual([
				{
					message: `studio-host: the host runs jest-roblox 1.0.0 (host protocol ${HELLO.protocol}) and this run uses 2.0.0 (host protocol ${HELLO.protocol + 1}). Run the same version on both.`,
					type: "error",
				},
			]);
			expect(closed).toHaveBeenCalledOnce();
		});

		it("should refuse a launch before the handshake", async ({ expect }) => {
			expect.assertions(2);

			const { client, launches, received } = connect();
			client.send(launchMessage());
			await settleAsync();

			expect(received).toStrictEqual([
				{ message: "studio-host: unexpected launch message.", type: "error" },
			]);
			expect(launches).toBeEmpty();
		});

		it.for([
			["a second hello", [HELLO, HELLO], [{ type: "ready" }]],
			["a prepare before the handshake", [{ type: "prepare" }], []],
			["a sign-in before the handshake", [{ type: "sign-in" }], []],
			["a launch before the plugin install", [HELLO, launchMessage()], [{ type: "ready" }]],
		] as const)("should refuse %s", async ([, messages, replies], { expect }) => {
			expect.assertions(2);

			const { client, dependencies, received } = connect();
			for (const message of messages) {
				client.send(message);
			}

			await settleAsync();

			expect(received).toStrictEqual([
				...replies,
				{
					message: `studio-host: unexpected ${messages.at(-1)!.type} message.`,
					type: "error",
				},
			]);
			expect(dependencies.installPluginAsync).not.toHaveBeenCalled();
		});

		it("should report a failed plugin install", async ({ expect }) => {
			expect.assertions(1);

			const { client, received } = connect({
				installPluginAsync: vi
					.fn<StudioHostDependencies["installPluginAsync"]>()
					.mockRejectedValue("rojo missing"),
			});
			client.send(HELLO);
			client.send({ type: "prepare" });
			await settleAsync();

			expect(received).toStrictEqual([
				{ type: "ready" },
				{ message: "rojo missing", type: "error" },
			]);
		});

		it("should refuse a kill while the plugin installs", async ({ expect }) => {
			expect.assertions(1);

			const { client, received } = connect();
			client.send(HELLO);
			client.send({ type: "prepare" });
			client.send({ type: "kill" });
			await settleAsync();

			expect(received).toContainEqual({
				message: "studio-host: unexpected kill message.",
				type: "error",
			});
		});

		it("should refuse a launch whose place is not a place file", async ({ expect }) => {
			expect.assertions(2);

			const { client, launches, received } = connect();
			client.send(HELLO);
			client.send({ type: "prepare" });
			await settleAsync();
			client.send(fromAny({ ...launchMessage(), placeExtension: ".exe" }));
			await settleAsync();

			expect(launches).toBeEmpty();
			expect(received).toStrictEqual([
				{ type: "ready" },
				{ manualPlugins: ["Old.rbxm"], pluginKey: "g2-key", type: "prepared" },
				{
					message:
						"studio-host: this run sent a launch message that the host cannot read. Run the same jest-roblox version on both.",
					type: "error",
				},
			]);
		});

		it("should take a launch line longer than the hello cap", async ({ expect }) => {
			expect.assertions(1);

			const { client, launches } = connect();
			client.send(HELLO);
			client.send({ type: "prepare" });
			await settleAsync();
			client.send({ ...launchMessage(), place: "A".repeat(128 * 1024) });
			await settleAsync();

			expect(launches).toHaveLength(1);
		});

		it("should report a launch that throws", async ({ expect }) => {
			expect.assertions(1);

			const { client, received } = connect({
				discoverStudioPath: () => {
					throw new Error("Roblox Studio not found");
				},
			});
			client.send(HELLO);
			client.send({ type: "prepare" });
			await settleAsync();
			client.send(launchMessage());
			await settleAsync();

			expect(received.at(-1)).toStrictEqual({
				message: "Roblox Studio not found",
				type: "error",
			});
		});

		it("should run one Studio and relay its life", async ({ expect, onTestFinished }) => {
			expect.assertions(5);

			const { closed, launches, openWork, received, studio, volume } =
				await launchedAsync(onTestFinished);

			expect(openWork.size).toBe(1);

			const [request] = launches;
			assert(request !== undefined);
			volume.writeFileSync(request.outputFile, "line\n");
			vi.advanceTimersByTime(1000);
			studio.events.emit("studioExit");
			studio.events.emit("exit");
			studio.events.emit("exit");
			await settleAsync();

			expect(received).toStrictEqual([
				{ type: "ready" },
				{ manualPlugins: ["Old.rbxm"], pluginKey: "g2-key", type: "prepared" },
				{ type: "started" },
				{ data: "line\n", type: "output" },
				{ type: "studio-exit" },
				{ type: "exit" },
			]);
			expect(volume.existsSync(RUN_DIRECTORY)).toBeFalse();
			expect(closed).toHaveBeenCalledOnce();
			expect(openWork.size).toBe(0);
		});

		it("should send Studio's log before it reports that Studio exited", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const { launches, received, studio, volume } = await launchedAsync(onTestFinished);
			const updateExit = [
				"2026-12-30T00:58:05.532Z,0.532345,cc84,6,Info [FLog::StartupUpdateUtils] interruptWithApplicationUpdateIfAvailable - Application is currently at version 0.751.0.7511605 and channel production. Latest version 0.751.0.7511608 with guid version-0f7d2691d8c34f57",
				"2026-12-30T00:58:06.374Z,1.374814,cc84,6,Warning [FLog::Output] About to exit application due to update.",
				"2026-12-30T00:58:06.374Z,1.374814,cc84,6 [FLog::Output] About to exit the application, doing cleanup.",
			].join("\n");
			volume.writeFileSync(STUDIO_LOG, `${launches[0]!.runScriptFile}\n${updateExit}`);
			studio.events.emit("studioExit");
			await settleAsync();

			expect(received.slice(-2)).toStrictEqual([
				{
					name: "0.1_Studio_new_last.log",
					text: `${CLIENT_SCRIPT}\n${updateExit}`,
					type: "log",
				},
				{ type: "studio-exit" },
			]);
		});

		it("should send the output Studio wrote before it exited", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { launches, received, studio, volume } = await launchedAsync(onTestFinished);
			volume.writeFileSync(launches[0]!.outputFile, "last\n");
			studio.events.emit("exit");
			await settleAsync();

			expect(received.slice(-2)).toStrictEqual([
				{ data: "last\n", type: "output" },
				{ type: "exit" },
			]);
			expect(vi.getTimerCount()).toBe(0);
		});

		it("should report the exit and stay up while Windows holds the run folder", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(4);

			const { closed, dependencies, received, studio, volume } =
				await launchedAsync(onTestFinished);
			const remove = vi
				.spyOn(dependencies.fileSystem, "rmSync")
				.mockImplementationOnce(refuseAccess)
				.mockImplementationOnce(refuseAccess);

			expect(() => studio.events.emit("exit")).not.toThrow();

			await settleAsync();

			expect(received.at(-1)).toStrictEqual({ type: "exit" });
			expect(closed).toHaveBeenCalledOnce();
			expect({
				attempts: remove.mock.calls.length,
				isLeft: volume.existsSync(RUN_DIRECTORY),
			}).toStrictEqual({ attempts: 3, isLeft: false });
		});

		it("should leave a run folder that Windows never releases", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(5);

			const { dependencies, received, studio, volume } = await launchedAsync(onTestFinished);
			const remove = vi
				.spyOn(dependencies.fileSystem, "rmSync")
				.mockImplementation(refuseAccess);
			studio.events.emit("exit");
			await settleAsync(40);

			expect(received.at(-1)).toStrictEqual({ type: "exit" });
			expect(remove).toHaveBeenCalledTimes(30);
			expect(vi.mocked(dependencies.sleepAsync).mock.calls).toStrictEqual(
				Array.from({ length: 29 }, () => [1000]),
			);
			expect(dependencies.writeLine).toHaveBeenLastCalledWith(
				`studio-host: left ${RUN_DIRECTORY} on the disk: EPERM, Permission denied`,
			);
			expect(volume.existsSync(RUN_DIRECTORY)).toBeTrue();
		});

		it("should report the exit when Windows refuses to read a Studio log", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { dependencies, received, studio, volume } = await launchedAsync(onTestFinished);
			volume.writeFileSync(STUDIO_LOG, "log");
			vi.spyOn(dependencies.fileSystem, "statSync").mockImplementation(refuseAccess);

			expect(() => studio.events.emit("exit")).not.toThrow();

			await settleAsync();

			expect(received.at(-1)).toStrictEqual({ type: "exit" });
		});

		it("should end a run whose launch fails after it starts", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(5);

			const { closed, dependencies, received, studio, volume } =
				await launchedAsync(onTestFinished);
			const remove = vi.spyOn(dependencies.fileSystem, "rmSync");
			studio.events.emit("error", new Error("hidden desktop launch failed"));
			studio.events.emit("error", new Error("the helper closed"));
			studio.events.emit("exit");
			await settleAsync();

			expect(received.slice(-2)).toStrictEqual([
				{ message: "hidden desktop launch failed", type: "error" },
				{ type: "exit" },
			]);
			expect(closed).toHaveBeenCalledOnce();
			expect(vi.getTimerCount()).toBe(0);
			expect(remove).toHaveBeenCalledOnce();
			expect(volume.existsSync(RUN_DIRECTORY)).toBeFalse();
		});

		it("should report a failed launch while Windows holds the run folder", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { client, dependencies, received, volume } = connect({
				launch: () => {
					throw new Error("spawn failed");
				},
			});
			vi.spyOn(dependencies.fileSystem, "rmSync").mockImplementationOnce(refuseAccess);
			client.send(HELLO);
			client.send({ type: "prepare" });
			await settleAsync();
			client.send(launchMessage());
			await settleAsync();

			expect(received.at(-1)).toStrictEqual({ message: "spawn failed", type: "error" });
			expect(volume.existsSync(RUN_DIRECTORY)).toBeFalse();
		});

		it("should kill and release only its own Studio", async ({ expect, onTestFinished }) => {
			expect.assertions(3);

			const { client, closed, studio } = await launchedAsync(onTestFinished);
			client.send({ graceCapMs: 600_000, type: "release" });
			client.send({ type: "kill" });
			await settleAsync();

			expect(studio.process.killOnLockRelease).toHaveBeenCalledExactlyOnceWith(60_000);
			expect(studio.process.kill).toHaveBeenCalledOnce();
			expect(closed).not.toHaveBeenCalled();
		});

		it("should refuse a second launch on one connection", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const { client, launches, received } = await launchedAsync(onTestFinished);
			client.send(launchMessage());
			await settleAsync();

			expect(received.at(-1)).toStrictEqual({
				message: "studio-host: unexpected launch message.",
				type: "error",
			});
			expect(launches).toHaveLength(1);
		});

		it("should not kill a run that already ended", async ({ expect, onTestFinished }) => {
			expect.assertions(2);

			const { clientEnd, closed, studio } = await launchedAsync(onTestFinished);
			studio.events.emit("exit");
			clientEnd.end();
			await settleAsync();

			expect(closed).toHaveBeenCalledOnce();
			expect(studio.process.kill).not.toHaveBeenCalled();
		});

		it("should kill Studio when the run disconnects", async ({ expect, onTestFinished }) => {
			expect.assertions(2);

			const { clientEnd, openWork, studio } = await launchedAsync(onTestFinished);
			clientEnd.end();
			await settleAsync();

			expect(studio.process.kill).toHaveBeenCalledOnce();
			expect(openWork.size).toBe(0);
		});
	});

	describe("studio-host sign-in", () => {
		function signInHost(
			logs: ReadonlyArray<string>,
			overrides: Partial<StudioHostDependencies> = {},
		) {
			let polls = 0;
			let time = 0;
			const host = fakeHostDependencies({
				now: () => time,
				sleepAsync: async (ms) => {
					time += ms;
					const text = logs[polls];
					polls++;
					if (text !== undefined) {
						host.volume.writeFileSync(STUDIO_LOG, text);
					}
				},
				...overrides,
			});
			return signInOn(host);
		}

		function signInOn(host: ReturnType<typeof fakeHostDependencies>) {
			const connection = connectTo(host);
			connection.client.send(HELLO);
			connection.client.send({ type: "sign-in" });
			return connection;
		}

		it("should start a plain Studio, relay the code and close once signed in", async ({
			expect,
		}) => {
			expect.assertions(4);

			const { closed, dependencies, launches, received, studio } = signInHost([
				CODE_LINE,
				`${CODE_LINE}\nAuthenticated : YES`,
			]);
			await settleAsync();

			expect(received).toStrictEqual([
				{ type: "ready" },
				{ code: "42V7DB", expiresAt: Date.UTC(2026, 11, 12, 10, 5), type: "sign-in-code" },
				{ type: "signed-in" },
			]);
			expect(
				launches.map(({ args, hiddenDesktop, placeFile, studioPath, writeLine }) => {
					return { args, hiddenDesktop, placeFile, studioPath, writeLine };
				}),
			).toStrictEqual([
				{
					args: [],
					hiddenDesktop: true,
					placeFile: path.join(STATE_DIRECTORY, "sign-in", "sign-in.rbxl"),
					studioPath: "C:/Roblox/RobloxStudioBeta.exe",
					writeLine: dependencies.writeLine,
				},
			]);
			expect(studio.process.kill).toHaveBeenCalledOnce();
			expect(closed).toHaveBeenCalledOnce();
		});

		it("should ignore a log that was there before Studio started", async ({ expect }) => {
			expect.assertions(1);

			const { received, volume } = signInHost([]);
			volume.writeFileSync(STUDIO_LOG, "Authenticated : YES");
			await settleAsync(400);

			expect(received.at(-1)).toStrictEqual({ type: "timed-out" });
		});

		it("should stop Studio when the client leaves", async ({ expect }) => {
			expect.assertions(3);

			const { clientEnd, openWork, received, studio } = signInHost([], {
				sleepAsync: async () => {
					clientEnd.end();
					await settleAsync();
				},
			});
			await settleAsync(20);

			expect(received).toStrictEqual([{ type: "ready" }]);
			expect(studio.process.kill).toHaveBeenCalledOnce();
			expect(openWork.size).toBe(0);
		});

		it("should report a Studio that cannot be found", async ({ expect }) => {
			expect.assertions(1);

			const { received } = signInHost([], {
				discoverStudioPath: () => {
					throw new Error("Roblox Studio not found");
				},
			});
			await settleAsync();

			expect(received.at(-1)).toStrictEqual({
				message: "Roblox Studio not found",
				type: "error",
			});
		});
	});
});
