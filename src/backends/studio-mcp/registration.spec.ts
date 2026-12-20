import { describe, it, type TestContext, vi } from "vitest";

import type { McpClient } from "./mcp-client.ts";
import { waitForStudioAsync } from "./registration.ts";

type Answer = Error | string;

interface FakeClient {
	readonly calls: Array<{ args: object; name: string }>;
	readonly client: McpClient;
}

function answer(queue: Array<Answer>): string {
	const next = queue.length > 1 ? queue.shift() : queue[0];
	if (next === undefined || next instanceof Error) {
		throw next ?? new Error("no answer");
	}

	return next;
}

function scriptedClient({
	lists,
	pings = ['"jest-roblox-ready"'],
}: {
	lists: ReadonlyArray<Answer>;
	pings?: ReadonlyArray<Answer>;
}): FakeClient {
	const calls: FakeClient["calls"] = [];
	const queues = new Map([
		["execute_luau", [...pings]],
		["list_roblox_studios", [...lists]],
	]);

	return {
		calls,
		client: {
			callToolAsync: async (name, args) => {
				calls.push({ name, args });
				return answer(queues.get(name) ?? []);
			},
			closeAsync: async () => {},
			executeLuauAsync: async (request) => {
				calls.push({ name: "execute_luau", args: request });
				return answer(queues.get("execute_luau") ?? []);
			},
		},
	};
}

function listing(...studios: ReadonlyArray<Record<string, unknown>>): string {
	return JSON.stringify({ studios });
}

async function waitAsync(
	fake: FakeClient,
	{
		bootWindowMs = 10_000,
		onTestFinished,
		startError,
	}: { bootWindowMs?: number; onTestFinished: TestContext["onTestFinished"]; startError?: Error },
): Promise<string> {
	vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const waiting = waitForStudioAsync({
		bootWindowMs,
		client: fake.client,
		studio: {
			fileName: "game-run1-0.rbxl",
			logPath: "/work/game-run1-0.log",
			startError: () => startError,
		},
	});
	const settled = waiting.catch(() => "rejected");
	await Promise.race([settled, vi.runAllTimersAsync()]);
	return waiting;
}

describe(waitForStudioAsync, () => {
	it("should return the id of the Studio that opened the copy in Edit mode", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const fake = scriptedClient({
			lists: [
				listing(
					{ id: "desktop", name: "game.rbxl", mode: "Edit" },
					{ id: "ours", name: "game-run1-0.rbxl", headless: true, mode: "Edit" },
				),
			],
		});

		await expect(waitAsync(fake, { onTestFinished })).resolves.toBe("ours");
	});

	it("should keep polling while the copy is loading or StudioMCP is joining", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const fake = scriptedClient({
			lists: [
				new Error("proxy joining"),
				"not json",
				JSON.stringify({ unexpected: true }),
				listing({ id: "ours", name: null, mode: "Edit" }),
				listing({ id: "ours", name: "game-run1-0.rbxl", mode: "Play" }),
				listing({ id: "desktop", name: "x", file: "C:\\work\\game.rbxl", mode: "Edit" }),
				listing({
					id: "ours",
					name: "x",
					file: "C:\\work\\game-run1-0.rbxl",
					mode: "Edit",
				}),
			],
		});

		await expect(waitAsync(fake, { onTestFinished })).resolves.toBe("ours");
		expect(fake.calls.filter(({ name }) => name === "list_roblox_studios")).toHaveLength(7);
	});

	it("should wait until the listed Studio runs Luau in its Edit DataModel", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const fake = scriptedClient({
			lists: [listing({ id: "ours", name: "game-run1-0.rbxl", mode: "Edit" })],
			pings: [new Error("not ready"), '"nil"', '"jest-roblox-ready"'],
		});

		await expect(waitAsync(fake, { onTestFinished })).resolves.toBe("ours");
		expect(
			fake.calls.filter(({ name }) => name === "execute_luau").map(({ args }) => args),
		).toStrictEqual(
			Array.from({ length: 3 }, () => {
				return { code: 'return "jest-roblox-ready"', studioId: "ours" };
			}),
		);
	});

	it("should fail with the log path when Studio cannot start", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const fake = scriptedClient({ lists: [listing()] });

		await expect(
			waitAsync(fake, { onTestFinished, startError: new Error("spawn ENOENT") }),
		).rejects.toThrow(
			"Headless Studio for game-run1-0.rbxl failed to start: spawn ENOENT. " +
				"See the Studio log: /work/game-run1-0.log",
		);
	});

	it("should fail with the log path when the boot window ends", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const fake = scriptedClient({ lists: [listing()] });

		await expect(waitAsync(fake, { bootWindowMs: 1000, onTestFinished })).rejects.toThrow(
			"Headless Studio for game-run1-0.rbxl did not register with StudioMCP within 1000 ms. " +
				"See the Studio log: /work/game-run1-0.log",
		);
		expect(fake.calls.filter(({ name }) => name === "list_roblox_studios")).toHaveLength(5);
	});
});
