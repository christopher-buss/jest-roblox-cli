import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { once } from "node:events";
import * as path from "node:path";
import { duplexPair } from "node:stream";
import { describe, it, type TestContext, vi } from "vitest";

import { FakeHelper } from "#test/helpers/unit/spec-fake-helper.ts";
import {
	helloMessage,
	launchMessage,
	type LineClient,
	lineClient,
	settleAsync,
} from "#test/helpers/unit/studio-host.ts";
import packageJson from "../../package.json" with { type: "json" };
import type { ChildProcessRunner } from "../process/child-process.ts";
import { runStudioHostCommandAsync, type StudioHostCommandDependencies } from "./command.ts";

const PROGRAM_DATA = String.raw`C:\ProgramData`;
const TOKEN_FILE = String.raw`C:\ProgramData\jest-roblox\studio-host.token`;
const FLAG_TOKEN_FILE = "C:/keys/flag/studio-host.token";
const ENV_TOKEN_FILE = "C:/keys/env/studio-host.token";
const STUDIO_FILE = "C:/Studio/RobloxStudioBeta.exe";
const TOKEN = "c".repeat(64);

type ClientLeaves = "after listen resolves" | "before listen resolves" | "never";

function commandDependencies(overrides: Partial<StudioHostCommandDependencies> = {}) {
	const memory = createMemoryFileSystem();
	const lines: Array<string> = [];
	const listen = vi.fn<StudioHostCommandDependencies["listen"]>(async () => {});
	const dependencies = {
		acquireSignInGateAsync: async () => () => {},
		childProcess: fromAny<ChildProcessRunner, unknown>({}),
		environment: { ProgramData: PROGRAM_DATA },
		fileSystem: memory.fileSystem,
		listen,
		platform: "win32" as NodeJS.Platform,
		sleepAsync: async () => {},
		stateDirectory: "C:/host/state",
		writeLine: (line) => {
			lines.push(line);
		},
		...overrides,
	} satisfies StudioHostCommandDependencies;
	return { ...memory, dependencies, lines, listen };
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function hostWithLeavingClient(
	useHostAsync: (session: { client: LineClient; helper: FakeHelper }) => Promise<() => void>,
	{
		leaves = "before listen resolves",
		...overrides
	}: Partial<StudioHostCommandDependencies> & { leaves?: ClientLeaves } = {},
) {
	const order: Array<string> = [];
	const stopped = Promise.withResolvers<void>();
	const helper = new FakeHelper();
	const host = commandDependencies({
		childProcess: fromAny<ChildProcessRunner, unknown>({
			execFileSync: () => {
				order.push("Studio stopped");
				helper.finish({ code: 0 });
				stopped.resolve();
				return "";
			},
			spawn: () => helper,
		}),
		environment: { JEST_ROBLOX_STUDIO_PATH: STUDIO_FILE, ProgramData: PROGRAM_DATA },
		listen: async (_pipe, onConnection) => {
			const [hostEnd, clientEnd] = duplexPair();
			onConnection(hostEnd);
			const client = lineClient(clientEnd);
			client.send(helloMessage({ token: TOKEN, version: packageJson.version }));
			const afterLeave = await useHostAsync({ client, helper });
			if (leaves === "never") {
				return;
			}

			const closed = once(hostEnd, "close");
			hostEnd.once("close", () => {
				setImmediate(afterLeave);
			});
			clientEnd.end();
			if (leaves === "before listen resolves") {
				await closed;
			}
		},
		...overrides,
	});
	host.volume.mkdirSync(path.win32.dirname(TOKEN_FILE), { recursive: true });
	host.volume.writeFileSync(TOKEN_FILE, TOKEN);
	host.volume.mkdirSync(path.posix.dirname(STUDIO_FILE), { recursive: true });
	host.volume.writeFileSync(STUDIO_FILE, "");
	return { ...host, order, stopped: stopped.promise };
}

async function launchWithoutPidAsync({
	client,
	helper,
}: {
	client: LineClient;
	helper: FakeHelper;
}): Promise<() => void> {
	client.send({ type: "prepare" });
	await settleAsync();
	client.send(launchMessage());
	await settleAsync();
	return () => {
		helper.stdout.emit("data", "4321\n");
	};
}

async function exitCodesAroundLimitAsync(
	dependencies: StudioHostCommandDependencies,
): Promise<{ after: Array<number>; before: Array<number> }> {
	const ended = vi.fn<(code: number) => void>();
	void runStudioHostCommandAsync([], dependencies).then(ended);
	await settleAsync(20);
	await vi.advanceTimersByTimeAsync(14_999);
	const before = ended.mock.calls.flat();
	await vi.advanceTimersByTimeAsync(1);
	return { after: ended.mock.calls.flat(), before };
}

describe(runStudioHostCommandAsync, () => {
	it("should refuse to run off Windows", async ({ expect }) => {
		expect.assertions(3);

		const { dependencies, lines, listen } = commandDependencies({ platform: "linux" });

		await expect(runStudioHostCommandAsync([], dependencies)).resolves.toBe(1);
		expect(lines).toStrictEqual(["studio-host is Windows only."]);
		expect(listen).not.toHaveBeenCalled();
	});

	it("should create a token file and listen on the default pipe", async ({ expect }) => {
		expect.assertions(4);

		const { dependencies, lines, listen, volume } = commandDependencies();

		await expect(runStudioHostCommandAsync([], dependencies)).resolves.toBe(0);
		expect(volume.readFileSync(TOKEN_FILE, "utf8")).toMatch(/^[\da-f]{64}\n$/u);
		expect(listen.mock.calls[0]![0]).toBe(String.raw`\\.\pipe\jest-roblox-studio-host`);
		expect(lines).toStrictEqual([
			String.raw`studio-host ${packageJson.version} listening on \\.\pipe\jest-roblox-studio-host`,
		]);
	});

	it("should not overwrite a token file that appears while it starts", async ({ expect }) => {
		expect.assertions(2);

		const { dependencies, volume } = commandDependencies();
		volume.mkdirSync(path.win32.dirname(TOKEN_FILE), { recursive: true });
		volume.writeFileSync(TOKEN_FILE, TOKEN);
		const racing = {
			...dependencies,
			fileSystem: { ...dependencies.fileSystem, existsSync: () => false },
		};

		await expect(runStudioHostCommandAsync([], racing)).rejects.toThrow("EEXIST");
		expect(volume.readFileSync(TOKEN_FILE, "utf8")).toBe(TOKEN);
	});

	it("should prefer flags over the environment and reuse a token", async ({ expect }) => {
		expect.assertions(2);

		const { dependencies, listen, volume } = commandDependencies({
			environment: {
				JEST_ROBLOX_STUDIO_HOST_PIPE: "from-env",
				JEST_ROBLOX_STUDIO_HOST_TOKEN_FILE: ENV_TOKEN_FILE,
			},
		});
		volume.mkdirSync("C:/keys/flag", { recursive: true });
		volume.writeFileSync(FLAG_TOKEN_FILE, `${TOKEN}\n`);
		await runStudioHostCommandAsync(
			["--pipe", "from-flag", "--token-file", FLAG_TOKEN_FILE],
			dependencies,
		);

		expect(listen.mock.calls[0]![0]).toBe(String.raw`\\.\pipe\from-flag`);
		expect(volume.existsSync(ENV_TOKEN_FILE)).toBeFalse();
	});

	it("should refuse a token file that holds no token", async ({ expect }) => {
		expect.assertions(1);

		const { dependencies, volume } = commandDependencies();
		volume.mkdirSync(path.win32.dirname(TOKEN_FILE), { recursive: true });
		volume.writeFileSync(TOKEN_FILE, "short");

		await expect(runStudioHostCommandAsync([], dependencies)).rejects.toThrow(
			"holds no valid token",
		);
	});

	it("should serve each connection with the token it holds", async ({ expect }) => {
		expect.assertions(1);

		const { dependencies, listen, volume } = commandDependencies();
		volume.mkdirSync(path.win32.dirname(TOKEN_FILE), { recursive: true });
		volume.writeFileSync(TOKEN_FILE, TOKEN);
		await runStudioHostCommandAsync([], dependencies);
		const [hostEnd, clientEnd] = duplexPair();
		listen.mock.calls[0]![1](hostEnd);
		clientEnd.setEncoding("utf8");
		const reply = new Promise((resolve) => {
			clientEnd.once("data", resolve);
		});
		clientEnd.write(
			`${JSON.stringify(helloMessage({ token: TOKEN, version: packageJson.version }))}\n`,
		);

		await expect(reply).resolves.toBe('{"type":"ready"}\n');
	});

	it("should stop the Studio of an open sign-in before it ends", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const poll = Promise.withResolvers<void>();
		const { dependencies, order, stopped } = hostWithLeavingClient(
			async ({ client, helper }) => {
				client.send({ type: "sign-in" });
				await settleAsync();
				helper.stdout.emit("data", "4321\n");
				return poll.resolve;
			},
			{ sleepAsync: async () => poll.promise },
		);
		await runStudioHostCommandAsync([], dependencies);
		order.push("host ended");
		await stopped;

		expect(order).toStrictEqual(["Studio stopped", "host ended"]);
	});

	it.for(["before listen resolves", "after listen resolves"] as const)(
		"should stop the Studio of a run without a PID whose client leaves %s",
		async (leaves, { expect, onTestFinished }) => {
			expect.assertions(1);

			useFakeTimers(onTestFinished);
			const { dependencies, order, stopped } = hostWithLeavingClient(launchWithoutPidAsync, {
				leaves,
			});
			await runStudioHostCommandAsync([], dependencies);
			order.push("host ended");
			await stopped;

			expect(order).toStrictEqual(["Studio stopped", "host ended"]);
		},
	);

	it("should end 15 seconds after listen resolves when a run stays connected", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { dependencies } = hostWithLeavingClient(launchWithoutPidAsync, { leaves: "never" });

		await expect(exitCodesAroundLimitAsync(dependencies)).resolves.toStrictEqual({
			after: [0],
			before: [],
		});
	});

	it("should log a Studio that does not stop and end after 15 seconds", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const { dependencies, lines } = hostWithLeavingClient(
			async ({ client }) => {
				client.send({ type: "sign-in" });
				await settleAsync();
				return () => {};
			},
			{ sleepAsync: async () => new Promise(() => {}) },
		);

		await expect(exitCodesAroundLimitAsync(dependencies)).resolves.toStrictEqual({
			after: [0],
			before: [],
		});
		expect(lines.at(-1)).toBe(
			"studio-host: ended while 1 Studio had not stopped after 15 seconds.",
		);
	});

	it("should leave no timer when no Studio is open", async ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		await runStudioHostCommandAsync([], commandDependencies().dependencies);

		expect(vi.getTimerCount()).toBe(0);
	});

	it("should drop a connection over the limit until another closes", async ({ expect }) => {
		expect.assertions(3);

		const { dependencies, listen } = commandDependencies();
		await runStudioHostCommandAsync([], dependencies);
		const onConnection = listen.mock.calls[0]![1];
		const hostEnds = Array.from({ length: 9 }, () => {
			const [hostEnd, clientEnd] = duplexPair();
			clientEnd.on("error", () => {});
			onConnection(hostEnd);
			return hostEnd;
		});

		expect(hostEnds.map((hostEnd) => hostEnd.destroyed)).toStrictEqual([
			...Array.from<boolean>({ length: 8 }).fill(false),
			true,
		]);

		hostEnds[0]!.destroy();
		await new Promise((resolve) => {
			setImmediate(resolve);
		});
		const [late] = duplexPair();
		onConnection(late);

		expect(late.destroyed).toBe(false);

		const [over] = duplexPair();
		onConnection(over);

		expect(over.destroyed).toBe(true);
	});
});
