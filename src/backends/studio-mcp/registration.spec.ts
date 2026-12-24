import { getEventListeners } from "node:events";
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
	pings = ["jest-roblox-ready"],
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

const LOG_HINT = "See the Studio log: /work/game-run1-0.log";
const REQUIREMENTS =
	"Headless Studio needs a Studio build 0.752.400.7521754 or later from the Headless Studio " +
	"channel, an account enrolled in the Headless Studio Early Access program, and Studio " +
	`signed in as the same user. ${LOG_HINT}`;

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

async function waitAsync(
	fake: FakeClient,
	{
		bootWindowMs = 10_000,
		isAutoSelected = false,
		onTestFinished,
		signal = AbortSignal.any([]),
		stopReason,
	}: {
		bootWindowMs?: number;
		isAutoSelected?: boolean;
		onTestFinished: TestContext["onTestFinished"];
		signal?: AbortSignal;
		stopReason?: string;
	},
): Promise<string> {
	useFakeTimers(onTestFinished);
	const waiting = waitForStudioAsync({
		bootWindowMs,
		client: fake.client,
		isAutoSelected,
		signal,
		studio: {
			fileName: "game-run1-0.rbxl",
			logPath: "/work/game-run1-0.log",
			stopReason: () => stopReason,
		},
	});
	const settled = waiting.catch(() => "rejected");
	await Promise.race([settled, vi.runAllTimersAsync()]);
	return waiting;
}

describe(waitForStudioAsync, () => {
	it("should return the id of the Studio whose listed file is the copy in Edit mode", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const fake = scriptedClient({
			lists: [
				listing(
					{ id: "desktop", name: "game-run1-0.rbxl", mode: "Edit" },
					{
						id: "ours",
						name: null,
						file: "game-run1-0.rbxl",
						headless: true,
						mode: "Edit",
					},
				),
			],
		});

		await expect(waitAsync(fake, { onTestFinished })).resolves.toBe("ours");
	});

	it("should keep polling while the copy is loading or StudioMCP is joining", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const fake = scriptedClient({
			lists: [
				new Error("proxy joining"),
				"not json",
				JSON.stringify({ unexpected: true }),
				listing({ id: "ours", name: null, headless: true, mode: "Edit" }),
				listing({ id: "ours", file: "game-run1-0.rbxl", headless: true, mode: "Play" }),
				listing({ id: "desktop", file: "game.rbxl", headless: true, mode: "Edit" }),
				listing({ id: "ours", file: "game-run1-0.rbxl", headless: true, mode: "Edit" }),
			],
		});

		const run = new AbortController();

		await expect(waitAsync(fake, { onTestFinished, signal: run.signal })).resolves.toBe("ours");
		expect(fake.calls.filter(({ name }) => name === "list_roblox_studios")).toHaveLength(7);
		expect(getEventListeners(run.signal, "abort")).toStrictEqual([]);
	});

	it("should wait until the listed Studio runs Luau in its Edit DataModel", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const fake = scriptedClient({
			lists: [
				listing({ id: "ours", file: "game-run1-0.rbxl", headless: true, mode: "Edit" }),
			],
			pings: [new Error("not ready"), "nil", "jest-roblox-ready"],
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

	it("should fail with the requirements when Studio exits before it registers", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const fake = scriptedClient({ lists: [listing()] });

		await expect(
			waitAsync(fake, { onTestFinished, stopReason: "exited with code 1" }),
		).rejects.toThrow(
			"Headless Studio for game-run1-0.rbxl exited with code 1 before it registered with " +
				`StudioMCP. ${REQUIREMENTS}`,
		);
	});

	it("should fail with the requirements when Studio opens the copy without --headless", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const fake = scriptedClient({
			lists: [listing({ id: "ours", file: "game-run1-0.rbxl", mode: "Edit" })],
		});

		await expect(waitAsync(fake, { onTestFinished })).rejects.toThrow(
			"Headless Studio for game-run1-0.rbxl is not listed as headless: this Studio build " +
				`ignores --headless. ${REQUIREMENTS}`,
		);
		expect(fake.calls.map(({ name }) => name)).toStrictEqual(["list_roblox_studios"]);
	});

	it("should fail with the requirements when the boot window ends", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const fake = scriptedClient({ lists: [listing()] });

		await expect(waitAsync(fake, { bootWindowMs: 1000, onTestFinished })).rejects.toThrow(
			"Headless Studio for game-run1-0.rbxl did not register with StudioMCP within the " +
				`1000 ms boot window. ${REQUIREMENTS}`,
		);
		expect(fake.calls.filter(({ name }) => name === "list_roblox_studios")).toHaveLength(5);
	});

	it.for([
		[
			"exited with code 1 before it registered with StudioMCP",
			{ stopReason: "exited with code 1" },
			[],
		],
		[
			"is not listed as headless: this Studio build ignores --headless",
			{},
			[{ id: "ours", file: "game-run1-0.rbxl", mode: "Edit" }],
		],
		[
			"did not register with StudioMCP within the 1000 ms boot window",
			{ bootWindowMs: 1000 },
			[],
		],
	] as const)(
		"should name the way to full Studio when auto selected a Studio that %s",
		async ([failure, options, studios], { expect, onTestFinished }) => {
			expect.assertions(1);

			const fake = scriptedClient({ lists: [listing(...studios)] });

			await expect(
				waitAsync(fake, { ...options, isAutoSelected: true, onTestFinished }),
			).rejects.toThrowWithMessage(
				Error,
				`Headless Studio for game-run1-0.rbxl ${failure}. ${REQUIREMENTS.slice(0, -LOG_HINT.length)}The auto backend selected studio-mcp. To run on full Studio, use --backend studio-cli, or set backend: "studio-cli" in the config. ${LOG_HINT}`,
			);
		},
	);

	it("should stop polling when the run is aborted", async ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const run = new AbortController();
		const settled = waitForStudioAsync({
			bootWindowMs: 10_000,
			client: scriptedClient({ lists: [listing()] }).client,
			isAutoSelected: false,
			signal: run.signal,
			studio: { fileName: "game-run1-0.rbxl", logPath: "/work/x.log", stopReason: () => {} },
		}).catch((err) => err);
		await vi.advanceTimersByTimeAsync(600);
		run.abort(new Error("interrupted"));

		await expect(settled).resolves.toStrictEqual(new Error("interrupted"));
		expect(vi.getTimerCount()).toBe(0);
	});

	it("should list no Studio once the run is aborted", async ({ expect, onTestFinished }) => {
		expect.assertions(2);

		const run = new AbortController();
		run.abort(new Error("interrupted"));
		const fake = scriptedClient({ lists: [listing()] });

		await expect(waitAsync(fake, { onTestFinished, signal: run.signal })).rejects.toThrow(
			"interrupted",
		);
		expect(fake.calls).toStrictEqual([]);
	});

	it("should not ping a Studio listed after the run aborts", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const run = new AbortController();
		const fake = scriptedClient({
			lists: [
				listing({ id: "ours", file: "game-run1-0.rbxl", headless: true, mode: "Edit" }),
			],
		});
		const aborting = {
			calls: fake.calls,
			client: {
				...fake.client,
				callToolAsync: async (name, args) => {
					run.abort(new Error("interrupted"));
					return fake.client.callToolAsync(name, args);
				},
			},
		} satisfies FakeClient;

		await expect(waitAsync(aborting, { onTestFinished, signal: run.signal })).rejects.toThrow(
			"interrupted",
		);
		expect(fake.calls.map(({ name }) => name)).toStrictEqual(["list_roblox_studios"]);
	});
});
