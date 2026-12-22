import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import { duplexPair } from "node:stream";
import { describe, it, type TestContext, vi } from "vitest";

import { lineClient } from "#test/helpers/unit/studio-host.ts";
import type { StudioCliLaunchRequest, StudioCliProcess } from "../backends/studio/cli/cli-types.ts";
import type { ChildProcessRunner } from "../utils/child-process.ts";
import type { FileSystem } from "../utils/file-system.ts";
import { runStudioSignInCommandAsync, type SignInCommandDependencies } from "./command.ts";

const START = Date.UTC(2026, 11, 12, 10, 0);
const STUDIO = path.resolve("/Roblox/RobloxStudioBeta.exe");
const APP_DATA = path.resolve("/appdata");
const LOGS = path.join(APP_DATA, "Roblox", "logs");
const STUDIO_LOG = path.join(LOGS, "0.1_Studio_new_last.log");
const TOKEN_FILE = "C:/keys/studio-host.token";
const TOKEN = "e".repeat(64);
const EXPIRY = START + 300_000;
const CODE_LINE = `QR Create returned error: body=${JSON.stringify({
	code: "42V7DB",
	expirationTime: "2026-12-12T10:05:00.000Z",
})}`;
const CODE_LINES = [
	"Quick Sign-In code: 42V7DB",
	"It expires at 2026-12-12T10:05:00.000Z.",
	"Approve it from a Roblox app or browser that is signed in to the account Studio should use.",
];

type SessionQuery = (
	...args: [
		file: string,
		args: Array<string>,
		options: object,
		callback: (error: Error | null, stdout: string) => void,
	]
) => void;

function setup({
	gateWaitMs = 0,
	hasHost = false,
	logs = [],
	...overrides
}: Partial<SignInCommandDependencies> & {
	gateWaitMs?: number;
	hasHost?: boolean;
	logs?: ReadonlyArray<string>;
} = {}) {
	const memory = createMemoryFileSystem({
		[path.join(LOGS, ".keep")]: "",
		[STUDIO]: "",
		[TOKEN_FILE]: `${TOKEN}\n`,
	});
	let time = START;
	let polls = 0;
	const lines: Array<string> = [];
	const launches: Array<StudioCliLaunchRequest> = [];
	const kill = vi.fn<() => void>();
	const [clientEnd, hostEnd] = duplexPair();
	const host = lineClient(hostEnd);
	const fileSystem = fromAny<FileSystem, unknown>({
		...memory.fileSystem,
		readdirSync: (directory: string) => {
			if (directory !== "\\\\.\\pipe\\") {
				return memory.fileSystem.readdirSync(directory);
			}

			return hasHost ? ["ci-studio"] : [];
		},
	});
	let interrupt: (() => void) | undefined;
	const stopWatching = vi.fn<() => void>();
	const dependencies = {
		acquireSignInGateAsync: async () => {
			time += gateWaitMs;
			return () => {};
		},
		childProcess: fromAny<ChildProcessRunner, unknown>({
			execFile: vi.fn<SessionQuery>((...args) => {
				args[3](null, "0\n");
			}),
		}),
		connect: async () => clientEnd,
		environment: { JEST_ROBLOX_STUDIO_PATH: STUDIO, LOCALAPPDATA: APP_DATA },
		fileSystem,
		launch: (request) => {
			launches.push(request);
			return fromAny<StudioCliProcess, unknown>({ kill });
		},
		now: () => time,
		platform: "win32" as NodeJS.Platform,
		sleepAsync: async (ms) => {
			time += ms;
			const text = logs[polls];
			polls++;
			if (text !== undefined) {
				memory.volume.writeFileSync(STUDIO_LOG, text);
			}
		},
		stateDirectory: path.resolve("/state"),
		watchInterrupt: (onInterrupt) => {
			interrupt = onInterrupt;
			return stopWatching;
		},
		writeLine: (line) => {
			lines.push(line);
		},
		...overrides,
	} satisfies SignInCommandDependencies;
	return {
		clientEnd,
		dependencies,
		host,
		interrupt: () => interrupt?.(),
		kill,
		launches,
		lines,
		stopWatching,
		time: () => time,
	};
}

function hostArgs(): Array<string> {
	return ["--pipe", "ci-studio", "--token-file", TOKEN_FILE];
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ now: START, toFake: ["setTimeout", "clearTimeout", "Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

async function settleAsync(): Promise<void> {
	for (let index = 0; index < 5; index++) {
		await new Promise((resolve) => {
			setImmediate(resolve);
		});
	}
}

describe(runStudioSignInCommandAsync, () => {
	it("should sign in a Studio it starts here when no host serves it", async ({ expect }) => {
		expect.assertions(4);

		const { dependencies, kill, launches, lines } = setup({
			logs: [CODE_LINE, `${CODE_LINE}\nAuthenticated : YES`],
		});

		await expect(runStudioSignInCommandAsync([], dependencies)).resolves.toBe(0);
		expect(lines).toStrictEqual([...CODE_LINES, "Studio is signed in."]);
		expect(launches.map(({ args, studioPath }) => ({ args, studioPath }))).toStrictEqual([
			{
				args: [],
				studioPath: expect.stringMatching(/[/\\]Roblox[/\\]RobloxStudioBeta\.exe$/u),
			},
		]);
		expect(kill).toHaveBeenCalledOnce();
	});

	it("should stop at --timeout when Studio shows no state", async ({ expect }) => {
		expect.assertions(3);

		const { dependencies, lines, time } = setup();

		await expect(
			runStudioSignInCommandAsync(["--timeout", "3000"], dependencies),
		).resolves.toBe(1);
		expect(lines).toStrictEqual(["Studio showed no sign-in state in time."]);
		expect(time()).toBe(START + 3000);
	});

	it("should count the wait for the gate against --timeout", async ({ expect }) => {
		expect.assertions(2);

		const { dependencies, time } = setup({ gateWaitMs: 2000 });

		await expect(
			runStudioSignInCommandAsync(["--timeout", "3000"], dependencies),
		).resolves.toBe(1);
		expect(time()).toBe(START + 3000);
	});

	it("should close Studio and stop on Ctrl+C", async ({ expect }) => {
		expect.assertions(4);

		const studio = setup();
		const { dependencies } = studio;
		const running = runStudioSignInCommandAsync([], {
			...dependencies,
			sleepAsync: async (ms) => {
				await dependencies.sleepAsync(ms);
				studio.interrupt();
			},
		});

		await expect(running).resolves.toBe(1);
		expect(studio.kill).toHaveBeenCalledOnce();
		expect(studio.time()).toBe(START + 1000);
		expect(studio.stopWatching).toHaveBeenCalledOnce();
	});

	it("should run on macOS too", async ({ expect }) => {
		expect.assertions(3);

		const { dependencies, launches, lines } = setup({
			environment: { JEST_ROBLOX_STUDIO_PATH: STUDIO },
			platform: "darwin",
		});

		await expect(
			runStudioSignInCommandAsync(["--timeout", "1000"], dependencies),
		).resolves.toBe(1);
		expect(lines).toStrictEqual(["Studio showed no sign-in state in time."]);
		expect(launches).toHaveLength(1);
	});

	it("should refuse other platforms", async ({ expect }) => {
		expect.assertions(2);

		const { dependencies, launches, lines } = setup({ platform: "linux" });

		await expect(runStudioSignInCommandAsync([], dependencies)).resolves.toBe(1);
		expect([lines, launches]).toStrictEqual([["studio-sign-in needs Windows or macOS."], []]);
	});

	it.for(["0", "1.5", "soon"])("should refuse --timeout %s", async (value, { expect }) => {
		expect.assertions(1);

		const { dependencies } = setup();

		await expect(
			runStudioSignInCommandAsync(["--timeout", value], dependencies),
		).rejects.toThrow(`studio-sign-in: --timeout must be a whole number of ms, not ${value}.`);
	});

	it("should take a --timeout up to the host's cap of 600000 ms", async ({ expect }) => {
		expect.assertions(2);

		const { dependencies } = setup({ logs: ["Authenticated : YES"] });

		await expect(
			runStudioSignInCommandAsync(["--timeout", "600000"], dependencies),
		).resolves.toBe(0);
		await expect(
			runStudioSignInCommandAsync(["--timeout", "600001"], dependencies),
		).rejects.toThrow("studio-sign-in: --timeout must be at most 600000 ms, not 600001.");
	});

	it("should sign in through the host the flags name", async ({ expect }) => {
		expect.assertions(4);

		const { dependencies, host, launches, lines } = setup({ hasHost: true });
		const running = runStudioSignInCommandAsync(hostArgs(), dependencies);
		await settleAsync();
		host.send(fromAny({ type: "ready" }));
		await settleAsync();
		host.send(fromAny({ code: "42V7DB", expiresAt: EXPIRY, type: "sign-in-code" }));
		host.send(fromAny({ type: "signed-in" }));

		await expect(running).resolves.toBe(0);
		expect(host.received).toMatchObject([{ token: TOKEN, type: "hello" }, { type: "sign-in" }]);
		expect(lines).toStrictEqual([...CODE_LINES, "Studio is signed in."]);
		expect(launches).toBeEmpty();
	});

	it("should find the host from the environment without flags", async ({ expect }) => {
		expect.assertions(2);

		const { dependencies, host, launches } = setup({ hasHost: true });
		const running = runStudioSignInCommandAsync([], {
			...dependencies,
			environment: {
				...dependencies.environment,
				JEST_ROBLOX_STUDIO_HOST_PIPE: "ci-studio",
				JEST_ROBLOX_STUDIO_HOST_TOKEN_FILE: TOKEN_FILE,
			},
		});
		await settleAsync();
		host.send(fromAny({ type: "ready" }));
		await settleAsync();
		host.send(fromAny({ type: "signed-in" }));

		await expect(running).resolves.toBe(0);
		expect(launches).toBeEmpty();
	});

	it.for([
		["expired", "The code expired before it was approved."],
		["timed-out", "Studio did not sign in in time."],
	] as const)("should fail when the host reports %s", async ([type, line], { expect }) => {
		expect.assertions(3);

		const { clientEnd, dependencies, host, lines } = setup({ hasHost: true });
		const running = runStudioSignInCommandAsync(hostArgs(), dependencies);
		await settleAsync();
		host.send(fromAny({ type: "ready" }));
		host.send(fromAny({ code: "42V7DB", expiresAt: EXPIRY, type: "sign-in-code" }));
		host.send(fromAny({ type }));

		await expect(running).resolves.toBe(1);
		expect(lines.at(-1)).toBe(line);
		expect(clientEnd.destroyed).toBeTrue();
	});

	it("should give up on a silent host at --timeout", async ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const { dependencies, host, lines } = setup({ hasHost: true, now: Date.now });
		const running = runStudioSignInCommandAsync(
			[...hostArgs(), "--timeout", "5000"],
			dependencies,
		);
		await vi.advanceTimersByTimeAsync(0);
		host.send(fromAny({ type: "ready" }));
		await vi.advanceTimersByTimeAsync(4999);
		const early = lines.length;
		await vi.advanceTimersByTimeAsync(1);

		await expect(running).resolves.toBe(1);
		expect([early, lines]).toStrictEqual([0, ["Studio showed no sign-in state in time."]]);
	});

	it.for([
		[
			"a host error",
			{ message: "Roblox Studio not found", type: "error" },
			"Roblox Studio not found",
		],
		["an unexpected reply", { type: "started" }, "studio-host sent started during a sign-in."],
	] as const)("should throw on %s", async ([, reply, message], { expect }) => {
		expect.assertions(1);

		const { dependencies, host } = setup({ hasHost: true });
		const running = runStudioSignInCommandAsync(hostArgs(), dependencies);
		await settleAsync();
		host.send(fromAny({ type: "ready" }));
		host.send(fromAny(reply));

		await expect(running).rejects.toThrow(message);
	});
});
