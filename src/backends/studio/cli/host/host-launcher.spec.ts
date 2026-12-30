import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { Buffer } from "node:buffer";
import * as path from "node:path";
import { type Duplex, duplexPair } from "node:stream";
import { assert, describe, it, type TestContext, vi } from "vitest";

import { helloMessage, lineClient } from "#test/helpers/unit/studio-host.ts";
import type { ChildProcessRunner } from "../../../../process/child-process.ts";
import type { StudioCliLaunchRequest, StudioCliProcess } from "../cli-types.ts";
import { type StudioHostConnectOptions, studioHostConnector } from "./host-launcher.ts";

const PIPE = "\\\\.\\pipe\\ci-studio";
const TOKEN_FILE = "C:/keys/studio-host.token";
const TOKEN = "d".repeat(64);
const WORK_DIRECTORY = path.resolve("/repo/.jest-roblox/studio-cli");
const LOG_DIRECTORY = path.join(WORK_DIRECTORY, "studio-host-logs");
const OUTPUT_FILE = path.resolve("/repo/.jest-roblox/studio-cli/output.log");
const CLIENT_PLACE = "C:/repo/game.rbxl";
const CLIENT_SCRIPT = "C:/repo/bootstrap.server.luau";
const REPLY_TIMEOUT_MS = 60_000;
const CLOSE_TIMEOUT_MS = 15_000;

const HOST_OFF_HINT =
	"To run without the host, pass --studioHost off to a test run, or set " +
	"JEST_ROBLOX_STUDIO_HOST=off for studio-sign-in.";

type SessionQuery = (
	...args: [
		file: string,
		args: Array<string>,
		options: object,
		callback: (error: Error | null, stdout: string) => void,
	]
) => void;

type ConnectorOptions = Parameters<typeof studioHostConnector>[0];

async function connectStudioHostAsync(options: ConnectorOptions) {
	return studioHostConnector(options)(WORK_DIRECTORY);
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function codedError(code: string): NodeJS.ErrnoException {
	return Object.assign(new Error(code), { code });
}

async function settleAsync(): Promise<void> {
	for (let index = 0; index < 5; index++) {
		await new Promise((resolve) => {
			setImmediate(resolve);
		});
	}
}

function hostSide(socket: Duplex) {
	const reader = lineClient(socket);
	return {
		closed: reader.closed,
		received: reader.received,
		reply: (message: JSONValue) => {
			socket.write(`${JSON.stringify(message)}\n`);
		},
	};
}

function setup({
	connectFailure,
	environment = {},
	sessionError = null,
	sessionId = "0\n",
	...overrides
}: Partial<ConnectorOptions> & {
	connectFailure?: NodeJS.ErrnoException;
	sessionError?: Error | null;
	sessionId?: string;
} = {}) {
	const memory = createMemoryFileSystem({
		[CLIENT_PLACE]: "place-bytes",
		[CLIENT_SCRIPT]: "print('run')",
		[TOKEN_FILE]: `${TOKEN}\n`,
	});
	const execFile = vi.fn<SessionQuery>((...args) => {
		args[3](sessionError, sessionId);
	});
	const [clientEnd, hostEnd] = duplexPair();
	const connect = vi.fn<StudioHostConnectOptions["connect"]>(
		async () => connectFailure ?? clientEnd,
	);
	const options = {
		childProcess: fromAny<ChildProcessRunner, unknown>({ execFile }),
		closeTimeoutMs: CLOSE_TIMEOUT_MS,
		connect,
		environment: {
			JEST_ROBLOX_STUDIO_HOST_PIPE: "ci-studio",
			JEST_ROBLOX_STUDIO_HOST_TOKEN_FILE: TOKEN_FILE,
			...environment,
		},
		fileSystem: memory.fileSystem,
		mode: undefined,
		platform: "win32" as NodeJS.Platform,
		replyTimeoutMs: REPLY_TIMEOUT_MS,
		version: "1.0.0",
		...overrides,
	} satisfies ConnectorOptions;
	return {
		...memory,
		clientEnd,
		connect,
		execFile,
		host: hostSide(hostEnd),
		hostEnd,
		options,
	};
}

function launchRequest(placeFile = CLIENT_PLACE): StudioCliLaunchRequest {
	return fromAny<StudioCliLaunchRequest, unknown>({
		headed: false,
		hiddenDesktop: true,
		outputFile: OUTPUT_FILE,
		placeFile,
		runScriptFile: CLIENT_SCRIPT,
	});
}

async function launchedAsync() {
	const context = setup();
	const run = await connectStudioHostAsync(context.options);
	assert(run !== undefined);
	context.host.reply({ type: "ready" });
	context.host.reply({ manualPlugins: [], pluginKey: "g2-key", type: "prepared" });
	await run.installPluginAsync();
	const studio = run.launch(launchRequest());
	await settleAsync();
	return { ...context, run, studio };
}

describe(studioHostConnector, () => {
	it.for([
		["the option is off", { mode: "off" }],
		["the environment turns it off", { environment: { JEST_ROBLOX_STUDIO_HOST: "off" } }],
		["the platform is not Windows", { platform: "linux" }],
		["the run is in a desktop session", { sessionId: "1\n" }],
	] as const)("should not use the host when %s", async ([, overrides], { expect }) => {
		expect.assertions(2);

		const { connect, options } = setup(overrides);

		await expect(connectStudioHostAsync(options)).resolves.toBeUndefined();
		expect(connect).not.toHaveBeenCalled();
	});

	it.for([
		["the desktop session has a name", { environment: { SESSIONNAME: "Console" } }],
		["the option is off", { mode: "off" }],
	] as const)("should not query the session when %s", async ([, overrides], { expect }) => {
		expect.assertions(2);

		const { execFile, options } = setup(overrides);

		await expect(connectStudioHostAsync(options)).resolves.toBeUndefined();
		expect(execFile).not.toHaveBeenCalled();
	});

	it("should query the session when its name is empty", async ({ expect }) => {
		expect.assertions(1);

		const { connect, options } = setup({ environment: { SESSIONNAME: "" } });
		await connectStudioHostAsync(options);

		expect(connect).toHaveBeenCalledExactlyOnceWith(PIPE);
	});

	it.for([
		["cannot start", new Error("spawn powershell.exe EPERM"), "spawn powershell.exe EPERM"],
		[
			"exits with an error",
			new Error("Command failed: powershell.exe -NoProfile\n"),
			"Command failed: powershell.exe -NoProfile",
		],
		[
			"does not finish in time",
			Object.assign(new Error("Command failed: powershell.exe\n"), { killed: true }),
			"PowerShell did not finish in 30 seconds",
		],
	] as const)(
		"should fail the run when the session query %s",
		async ([, cause, reason], { expect }) => {
			expect.assertions(2);

			const { connect, options } = setup({ sessionError: cause });

			await expect(connectStudioHostAsync(options)).rejects.toMatchObject({
				cause,
				message: `Cannot read the Windows session id to select studio-host: ${reason}. ${HOST_OFF_HINT}`,
			});
			expect(connect).not.toHaveBeenCalled();
		},
	);

	it.for(["", "0 0", "-1", "zero"])(
		"should fail the run when the session query prints %j",
		async (sessionId, { expect }) => {
			expect.assertions(2);

			const { connect, options } = setup({ sessionId: `${sessionId}\n` });

			await expect(connectStudioHostAsync(options)).rejects.toThrow(
				"Cannot read the Windows session id to select studio-host: PowerShell printed " +
					`"${sessionId}", not a whole number. ${HOST_OFF_HINT}`,
			);
			expect(connect).not.toHaveBeenCalled();
		},
	);

	it("should ask PowerShell for the session id", async ({ expect }) => {
		expect.assertions(1);

		const { execFile, options } = setup();
		await connectStudioHostAsync(options);

		expect(execFile).toHaveBeenCalledExactlyOnceWith(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				"[Diagnostics.Process]::GetCurrentProcess().SessionId",
			],
			{ encoding: "utf8", timeout: 30_000, windowsHide: true },
			expect.any(Function),
		);
	});

	it("should prefer the option over the environment", async ({ expect }) => {
		expect.assertions(1);

		const { connect, options } = setup({
			environment: { JEST_ROBLOX_STUDIO_HOST: "off" },
			mode: "auto",
		});
		await connectStudioHostAsync(options);

		expect(connect).toHaveBeenCalledExactlyOnceWith(PIPE);
	});

	it("should fail the run in session 0 when no host listens", async ({ expect }) => {
		expect.assertions(2);

		const cause = codedError("ENOENT");
		const { connect, options } = setup({ connectFailure: cause });

		await expect(connectStudioHostAsync(options)).rejects.toMatchObject({
			cause,
			message:
				`jest-roblox runs in Windows session 0, where Studio cannot start, and no studio-host listens on ${PIPE}. ` +
				`Start \`jest-roblox studio-host\` in the desktop user's session. ${HOST_OFF_HINT}`,
		});
		expect(connect).toHaveBeenCalledExactlyOnceWith(PIPE);
	});

	it("should fail the run when the host pipe refuses the connection", async ({ expect }) => {
		expect.assertions(2);

		const failure = codedError("EBUSY");
		const { options } = setup({ connectFailure: failure });
		const connecting = connectStudioHostAsync(options);

		await expect(connecting).rejects.toThrow(
			`studio-host pipe ${PIPE} refused the connection: EBUSY`,
		);
		await expect(connecting).rejects.toHaveProperty("cause", failure);
	});

	it("should fail the handshake when the host does not reply in time", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { options } = setup();
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		const install = run.installPluginAsync();
		await settleAsync();
		vi.advanceTimersByTime(REPLY_TIMEOUT_MS);

		await expect(install).rejects.toThrow(
			`studio-host sent no reply within ${REPLY_TIMEOUT_MS.toString()}ms.`,
		);
	});

	it.for([
		[
			"after a release",
			(studio: StudioCliProcess) => {
				studio.killOnLockRelease(1000);
			},
			1000,
		],
		[
			"after a kill",
			(studio: StudioCliProcess) => {
				void studio.kill();
			},
			0,
		],
	] as const)(
		"should drop a silent host's connection %s",
		async ([, teardown, graceMs], { expect, onTestFinished }) => {
			expect.assertions(2);

			useFakeTimers(onTestFinished);
			const { clientEnd, studio } = await launchedAsync();
			teardown(studio);
			vi.advanceTimersByTime(graceMs + CLOSE_TIMEOUT_MS - 1);

			expect(clientEnd.destroyed).toBeFalse();

			vi.advanceTimersByTime(1);

			expect(clientEnd.destroyed).toBeTrue();
		},
	);

	it("should drop a silent host's connection after close", async ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { clientEnd, options } = setup();
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		vi.spyOn(clientEnd, "end").mockReturnValue(clientEnd);
		run.close();
		vi.advanceTimersByTime(CLOSE_TIMEOUT_MS);

		expect(clientEnd.destroyed).toBeTrue();
	});

	it("should refuse an unknown mode in the environment", async ({ expect }) => {
		expect.assertions(1);

		const { options } = setup({ environment: { JEST_ROBLOX_STUDIO_HOST: "on" } });

		await expect(connectStudioHostAsync(options)).rejects.toThrow(
			"JEST_ROBLOX_STUDIO_HOST must be one of: auto, off",
		);
	});

	it("should name the token file it cannot read and drop the connection", async ({ expect }) => {
		expect.assertions(3);

		const { clientEnd, options } = setup({
			environment: { JEST_ROBLOX_STUDIO_HOST_TOKEN_FILE: undefined, ProgramData: "C:/data" },
		});
		const connecting = connectStudioHostAsync(options);

		await expect(connecting).rejects.toThrow(
			"studio-host is running, but this run cannot read its token file " +
				`C:/data\\jest-roblox\\studio-host.token. Let the CI account read it. ${HOST_OFF_HINT}`,
		);
		await expect(connecting).rejects.toHaveProperty("cause.code", "ENOENT");
		expect(clientEnd.destroyed).toBeTrue();
	});

	it("should leave no reply timer once the install ends", async ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { host, options } = setup();
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		const install = run.installPluginAsync();
		host.reply({ type: "ready" });
		host.reply({ manualPlugins: [], type: "prepared" });
		await install;

		expect(vi.getTimerCount()).toBe(0);
	});

	it("should not hold host messages that arrive after the install", async ({ expect }) => {
		expect.assertions(1);

		const { host, options } = setup();
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		host.reply({ type: "ready" });
		host.reply({ manualPlugins: [], type: "prepared" });
		await run.installPluginAsync();
		host.reply({ type: "started" });
		await settleAsync();
		const again = run.installPluginAsync();
		host.reply({ type: "ready" });
		host.reply({ manualPlugins: [], type: "prepared" });

		await expect(again).resolves.toBeUndefined();
	});

	it("should tell how far the host's launch came", async ({ expect, onTestFinished }) => {
		expect.assertions(3);

		vi.useFakeTimers({ now: 1000, toFake: ["Date"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const { host, studio } = await launchedAsync();

		expect(studio.launchStep!()).toBe("studio-host has not taken the launch");

		vi.setSystemTime(1700);
		host.reply({ type: "started" });
		await settleAsync();

		expect(studio.launchStep!()).toBe("studio-host took the launch after 700ms");

		vi.setSystemTime(3000);
		host.reply({ step: "Studio process 5 started after 9ms", type: "started" });
		await settleAsync();

		expect(studio.launchStep!()).toBe(
			"studio-host took the launch after 700ms; Studio process 5 started after 9ms",
		);
	});

	it("should prepare the run with the token and version", async ({ expect }) => {
		expect.assertions(3);

		const { connect, host, options } = setup({ environment: { JEST_ROBLOX_STUDIO_HOST: "" } });
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		host.reply({ type: "ready" });
		host.reply({ manualPlugins: ["Old.rbxm"], pluginKey: "g2-key", type: "prepared" });

		await expect(run.installPluginAsync()).resolves.toStrictEqual({
			key: "g2-key",
			manualPlugins: ["Old.rbxm"],
		});
		expect(connect).toHaveBeenCalledExactlyOnceWith(PIPE);
		expect(host.received).toStrictEqual([
			helloMessage({ token: TOKEN, version: "1.0.0" }),
			{ type: "prepare" },
		]);
	});

	it("should greet with the package version by default", async ({ expect }) => {
		expect.assertions(1);

		const { host, options } = setup();
		const { version: _version, ...withoutVersion } = options;
		const run = await connectStudioHostAsync(withoutVersion);
		assert(run !== undefined);
		host.reply({ type: "ready" });
		host.reply({ manualPlugins: [], type: "prepared" });
		await run.installPluginAsync();

		expect(host.received[0]).toStrictEqual({
			...helloMessage({ token: TOKEN, version: "" }),
			version: expect.stringMatching(/^\d+\.\d+\.\d+/u),
		});
	});

	it("should report no plugin when the host has no plugins folder", async ({ expect }) => {
		expect.assertions(1);

		const { host, options } = setup({ mode: "auto" });
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		host.reply({ type: "ready" });
		host.reply({ manualPlugins: [], type: "prepared" });

		await expect(run.installPluginAsync()).resolves.toBeUndefined();
	});

	it("should throw the host's refusal", async ({ expect }) => {
		expect.assertions(1);

		const { host, options } = setup();
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		const install = run.installPluginAsync();
		await settleAsync();
		host.reply({ message: "studio-host: the token does not match.", type: "error" });

		await expect(install).rejects.toThrow("studio-host: the token does not match.");
	});

	it.for([
		["ready", [{ type: "started" }]],
		["prepared", [{ type: "ready" }, { type: "started" }]],
	] as const)(
		"should refuse a reply out of order before %s",
		async ([expected, replies], { expect }) => {
			expect.assertions(1);

			const { host, options } = setup();
			const run = await connectStudioHostAsync(options);
			assert(run !== undefined);
			for (const reply of replies) {
				host.reply(reply);
			}

			await expect(run.installPluginAsync()).rejects.toThrow(
				`studio-host sent started where ${expected} was expected.`,
			);
		},
	);

	it("should fail the handshake when the host closes", async ({ expect }) => {
		expect.assertions(2);

		const { hostEnd, options } = setup();
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		const install = run.installPluginAsync();
		await settleAsync();
		hostEnd.end();

		await expect(install).rejects.toThrow("studio-host closed the connection.");
		await expect(run.installPluginAsync()).rejects.toThrow(
			"studio-host closed the connection.",
		);
	});

	it("should send the launch and mirror the host's files", async ({ expect }) => {
		expect.assertions(4);

		const { host, studio, volume } = await launchedAsync();
		const studioExit = vi.fn<() => void>();
		studio.onStudioExit!(studioExit);
		host.reply({ type: "ready" });
		host.reply({ manualPlugins: [], type: "prepared" });
		host.reply({ type: "started" });
		host.reply({ type: "signed-in" });
		host.reply({ data: "output line\n", type: "output" });
		host.reply({ name: "0.1_Studio_X_last.log", text: "log text", type: "log" });
		host.reply({ type: "studio-exit" });
		await settleAsync();

		expect(host.received.at(-1)).toStrictEqual({
			headed: false,
			hidden: true,
			place: Buffer.from("place-bytes").toString("base64"),
			placeExtension: ".rbxl",
			runScript: "print('run')",
			runScriptLabel: CLIENT_SCRIPT,
			type: "launch",
		});
		expect(volume.readFileSync(OUTPUT_FILE, "utf8")).toBe("output line\n");
		expect(volume.readFileSync(path.join(LOG_DIRECTORY, "0.1_Studio_X_last.log"), "utf8")).toBe(
			"log text",
		);
		expect(studioExit).toHaveBeenCalledOnce();
	});

	it.for(["C:/repo/game.rbxm", "C:/repo/game"])(
		"should refuse to send the place %s",
		async (placeFile, { expect }) => {
			expect.assertions(2);

			const { host, options } = setup();
			const run = await connectStudioHostAsync(options);
			assert(run !== undefined);

			expect(() => run.launch(launchRequest(placeFile))).toThrow(
				`studio-host can only run a .rbxl or .rbxlx place, not ${placeFile}.`,
			);

			await settleAsync();

			expect(host.received).toBeEmpty();
		},
	);

	it("should send an .rbxlx place under its own extension", async ({ expect }) => {
		expect.assertions(1);

		const place = "C:/repo/game.RBXLX";
		const { host, options, volume } = setup();
		volume.writeFileSync(place, "<roblox/>");
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		run.launch(launchRequest(place));
		await settleAsync();

		expect(host.received.at(-1)).toMatchObject({
			place: Buffer.from("<roblox/>").toString("base64"),
			placeExtension: ".rbxlx",
		});
	});

	it("should ask the host to kill or release its Studio", async ({ expect }) => {
		expect.assertions(2);

		const { host, studio } = await launchedAsync();
		studio.killOnLockRelease(15_000);
		void studio.kill();
		await settleAsync();

		expect(host.received.at(-2)).toStrictEqual({ graceCapMs: 15_000, type: "release" });
		expect(host.received.at(-1)).toStrictEqual({ type: "kill" });
	});

	it("should report errors and exit once", async ({ expect }) => {
		expect.assertions(3);

		const { host, hostEnd, studio } = await launchedAsync();
		const onError = vi.fn<(error: Error) => void>();
		const onExit = vi.fn<() => void>();
		studio.onError(onError);
		studio.onExit(onExit);
		host.reply({ message: "helper failed", type: "error" });
		host.reply({ type: "exit" });
		await settleAsync();
		hostEnd.end();
		await settleAsync();

		expect(onError).toHaveBeenCalledExactlyOnceWith(new Error("helper failed"));
		expect(onExit).toHaveBeenCalledOnce();
		expect(studio.studioLogDirectory).toBe(LOG_DIRECTORY);
	});

	it("should report first why the host refused the launch", async ({ expect }) => {
		expect.assertions(2);

		const { host, hostEnd, studio } = await launchedAsync();
		const onError = vi.fn<(error: Error) => void>();
		const onExit = vi.fn<() => void>();
		studio.onError(onError);
		studio.onExit(onExit);
		const refusal =
			"studio-host: this run sent a launch message that the host cannot read. Run the same jest-roblox version on both.";
		host.reply({ message: refusal, type: "error" });
		await settleAsync();
		hostEnd.end();
		await settleAsync();

		expect(onError.mock.calls[0]).toStrictEqual([new Error(refusal)]);
		expect(onExit).toHaveBeenCalledOnce();
	});

	it("should fail the run when the host closes before Studio exits", async ({ expect }) => {
		expect.assertions(2);

		const { hostEnd, studio } = await launchedAsync();
		const onError = vi.fn<(error: Error) => void>();
		const onExit = vi.fn<() => void>();
		studio.onError(onError);
		studio.onExit(onExit);
		hostEnd.end();
		await settleAsync();

		expect(onError).toHaveBeenCalledExactlyOnceWith(
			new Error("studio-host closed the connection before Studio exited."),
		);
		expect(onExit).toHaveBeenCalledOnce();
	});

	it("should keep a launched run's connection open on close", async ({ expect }) => {
		expect.assertions(1);

		const { host, run } = await launchedAsync();
		run.close();
		await settleAsync();

		expect(host.closed).not.toHaveBeenCalled();
	});

	it("should close the connection on request", async ({ expect }) => {
		expect.assertions(1);

		const { host, options } = setup();
		const run = await connectStudioHostAsync(options);
		assert(run !== undefined);
		run.close();
		await settleAsync();

		expect(host.closed).toHaveBeenCalledOnce();
	});
});
