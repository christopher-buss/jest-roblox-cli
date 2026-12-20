// cspell:ignore sabuiltin
import { fromAny } from "@total-typescript/shoehorn";

import type { Buffer } from "node:buffer";
import { describe, it, vi } from "vitest";

import { createFakeStudioMcp, type FakeStudioMcpOptions } from "#test/helpers/fake-studio-mcp.ts";
import { connectMcpAsync } from "./mcp-client.ts";

type McpChild = Parameters<typeof connectMcpAsync>[0]["child"];

async function nextTurnAsync(): Promise<void> {
	return new Promise((resolve) => {
		setImmediate(resolve);
	});
}

async function connectAsync(options: FakeStudioMcpOptions) {
	const fake = createFakeStudioMcp(options);
	const client = await connectMcpAsync({
		child: fromAny<McpChild, unknown>(fake.child),
		clientVersion: "1.2.3",
		signal: AbortSignal.any([]),
		timeoutMs: 10_000,
	});
	return { client, fake };
}

function useFakeTimeouts(onTestFinished: (callback: () => void) => void): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

async function connectLingeringAsync(onTestFinished: (callback: () => void) => void) {
	const connected = await connectAsync({ ignoreStdinEnd: true, onTool: () => ({ text: "" }) });
	useFakeTimeouts(onTestFinished);
	return connected;
}

describe(connectMcpAsync, () => {
	it("should initialize, then notify, before any tool call", async ({ expect }) => {
		expect.assertions(1);

		const { client, fake } = await connectAsync({ onTool: () => ({ text: "{}" }) });
		await client.callToolAsync("list_roblox_studios", {});

		expect(fake.methods).toStrictEqual([
			"initialize",
			"notifications/initialized",
			"tools/call",
		]);
	});

	it("should open with a JSON-RPC 2.0 initialize that names the client and protocol", async ({
		expect,
	}) => {
		expect.assertions(1);

		const fake = createFakeStudioMcp({ onTool: () => ({ text: "" }) });
		const lines: Array<string> = [];
		fake.child.stdin.on("data", (chunk: Buffer) => {
			lines.push(...chunk.toString().split("\n").filter(Boolean));
		});
		await connectMcpAsync({
			child: fromAny<McpChild, unknown>(fake.child),
			clientVersion: "1.2.3",
			signal: AbortSignal.any([]),
			timeoutMs: 10_000,
		});

		expect(JSON.parse(lines[0]!)).toStrictEqual({
			id: 1,
			jsonrpc: "2.0",
			method: "initialize",
			params: {
				capabilities: {},
				clientInfo: { name: "jest-roblox", version: "1.2.3" },
				protocolVersion: "2024-11-05",
			},
		});
	});

	it("should join the text parts of a tool result with newlines", async ({ expect }) => {
		expect.assertions(1);

		const { client, fake } = await connectAsync({ onTool: async () => new Promise(() => {}) });
		const call = client.callToolAsync("list_roblox_studios", {});
		fake.child.stdout.write(
			'{"jsonrpc":"2.0","id":2,"result":{"content":[{"text":"a"},{"text":"b"}]}}\n',
		);

		await expect(call).resolves.toBe("a\nb");
	});

	it("should return the text of a tool call and send its arguments", async ({ expect }) => {
		expect.assertions(2);

		const { client, fake } = await connectAsync({
			onTool: ({ name }) => ({ text: `ran ${name}` }),
		});

		await expect(
			client.callToolAsync("execute_luau", { code: "return 1", studio_id: "a" }),
		).resolves.toBe("ran execute_luau");
		expect(fake.calls).toStrictEqual([
			{ name: "execute_luau", arguments: { code: "return 1", studio_id: "a" } },
		]);
	});

	it("should run Luau in the Edit DataModel, with the timeout in whole seconds", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { client, fake } = await connectAsync({ onTool: () => ({ text: "ok" }) });
		await client.executeLuauAsync({ code: "return 1", studioId: "a" });
		await client.executeLuauAsync({ code: "return 2", studioId: "b", timeoutMs: 1500 });

		expect(fake.calls).toStrictEqual([
			{
				name: "execute_luau",
				arguments: { code: "return 1", datamodel_type: "Edit", studio_id: "a" },
			},
			{
				name: "execute_luau",
				arguments: { code: "return 2", datamodel_type: "Edit", studio_id: "b", timeout: 2 },
			},
		]);
	});

	it("should match concurrent answers to their calls", async ({ expect }) => {
		expect.assertions(1);

		const releases: Array<() => void> = [];
		const { client } = await connectAsync({
			onTool: async ({ arguments: args }) => {
				await new Promise<void>((resolve) => {
					releases.push(resolve);
				});
				return { text: String(args["code"]) };
			},
		});
		const first = client.callToolAsync("execute_luau", { code: "first" });
		const second = client.callToolAsync("execute_luau", { code: "second" });
		await nextTurnAsync();
		releases[1]!();
		releases[0]!();

		await expect(Promise.all([first, second])).resolves.toStrictEqual(["first", "second"]);
	});

	it("should skip output lines that are not JSON-RPC", async ({ expect }) => {
		expect.assertions(1);

		const { client, fake } = await connectAsync({ onTool: () => ({ text: "ok" }) });
		fake.child.stdout.write('Starting proxy\n{"note":true}\n\n');

		await expect(client.callToolAsync("list_roblox_studios", {})).resolves.toBe("ok");
	});

	it("should read a response split across output chunks", async ({ expect }) => {
		expect.assertions(1);

		const { client, fake } = await connectAsync({ onTool: async () => new Promise(() => {}) });
		fake.child.stdout.write('{"jsonrpc":"2.0","id":2,"result":{"content":[{"text":');
		const call = client.callToolAsync("list_roblox_studios", {});
		await nextTurnAsync();
		fake.child.stdout.write('"joined"}]}}\n');

		await expect(call).resolves.toBe("joined");
	});

	it("should hold a response until the newline that ends it", async ({ expect }) => {
		expect.assertions(2);

		const { client, fake } = await connectAsync({ onTool: async () => new Promise(() => {}) });
		let answer: string | undefined;
		void client.callToolAsync("list_roblox_studios", {}).then((text) => {
			answer = text;
		});
		fake.child.stdout.write('{"jsonrpc":"2.0","id":2,"result":{"content":[{"text":"held"}]}}');
		await nextTurnAsync();

		expect(answer).toBeUndefined();

		fake.child.stdout.write("\n");
		await nextTurnAsync();

		expect(answer).toBe("held");
	});

	it("should drop a response that came before its call", async ({ expect }) => {
		expect.assertions(1);

		const { client, fake } = await connectAsync({
			onTool: ({ arguments: args }) => ({ text: String(args["code"]) }),
		});
		fake.child.stdout.write(
			'{"jsonrpc":"2.0","id":3,"result":{"content":[{"text":"stale"}]}}\n',
		);
		await client.callToolAsync("execute_luau", { code: "first" });

		await expect(client.callToolAsync("execute_luau", { code: "second" })).resolves.toBe(
			"second",
		);
	});

	it("should throw a tool error without the Assistant prefix", async ({ expect }) => {
		expect.assertions(1);

		const { client } = await connectAsync({
			onTool: () => {
				return {
					isError: true,
					text: [
						"sabuiltin_Assistant.rbxm.Assistant.Packages._Index.AssistantUI.AssistantUI.Tools.ExecuteLuauTool:285:",
						"sabuiltin_Assistant.rbxm.Assistant.Packages._Index.AssistantUI.AssistantUI.Util.CommandExecution:80:",
						"AssistantCommand:1: boom",
					].join(" "),
				};
			},
		});

		await expect(client.callToolAsync("execute_luau", {})).rejects.toThrow(
			/^execute_luau failed: boom$/,
		);
	});

	it("should throw a protocol error with its message", async ({ expect }) => {
		expect.assertions(1);

		const { client } = await connectAsync({ onTool: () => ({ error: "unknown tool" }) });

		await expect(client.callToolAsync("nope", {})).rejects.toThrow(
			"StudioMCP error: unknown tool",
		);
	});

	it("should reject the handshake when initialize fails", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			connectAsync({ initializeError: "bad version", onTool: () => ({ text: "" }) }),
		).rejects.toThrow("StudioMCP error: bad version");
	});

	it("should reject pending and later calls when StudioMCP exits", async ({ expect }) => {
		expect.assertions(2);

		const { client, fake } = await connectAsync({
			onTool: async () => new Promise(() => {}),
		});
		const pending = client.callToolAsync("execute_luau", {});
		await nextTurnAsync();
		fake.child.emit("close", 3);

		await expect(pending).rejects.toThrow("StudioMCP exited with code 3");
		await expect(client.callToolAsync("list_roblox_studios", {})).rejects.toThrow(
			"StudioMCP exited with code 3",
		);
	});

	it("should reject the handshake when StudioMCP cannot start", async ({ expect }) => {
		expect.assertions(1);

		const fake = createFakeStudioMcp({ onTool: () => ({ text: "" }) });
		fake.child.stdin.removeAllListeners("data");
		const connecting = connectMcpAsync({
			child: fromAny<McpChild, unknown>(fake.child),
			clientVersion: "1.2.3",
			signal: AbortSignal.any([]),
			timeoutMs: 10_000,
		});
		fake.child.emit("error", new Error("spawn StudioMCP ENOENT"));

		await expect(connecting).rejects.toThrow("spawn StudioMCP ENOENT");
	});

	it("should kill a StudioMCP that does not answer the handshake in time", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const fake = createFakeStudioMcp({ onTool: () => ({ text: "" }) });
		fake.child.stdin.removeAllListeners("data");
		const connecting = connectMcpAsync({
			child: fromAny<McpChild, unknown>(fake.child),
			clientVersion: "1.2.3",
			signal: AbortSignal.any([]),
			timeoutMs: 5000,
		}).catch((err) => err);
		await vi.advanceTimersByTimeAsync(4999);

		expect(fake.child.kills).toHaveLength(0);

		await vi.advanceTimersByTimeAsync(1);

		await expect(connecting).resolves.toStrictEqual(
			new Error("StudioMCP did not answer within 5000 ms"),
		);
		expect(fake.child.kills).toHaveLength(1);
	});

	it("should kill StudioMCP and close its pipes when the run is aborted during the handshake", async ({
		expect,
	}) => {
		expect.assertions(3);

		const run = new AbortController();
		const fake = createFakeStudioMcp({ onTool: () => ({ text: "" }) });
		fake.child.stdin.removeAllListeners("data");
		const connecting = connectMcpAsync({
			child: fromAny<McpChild, unknown>(fake.child),
			clientVersion: "1.2.3",
			signal: run.signal,
			timeoutMs: 10_000,
		});
		run.abort(new Error("interrupted"));

		await expect(connecting).rejects.toThrow("interrupted");
		expect(fake.child.kills).toHaveLength(1);
		expect(
			[fake.child.stdin, fake.child.stdout, fake.child.stderr].map(
				({ destroyed }) => destroyed,
			),
		).toStrictEqual([true, true, true]);
	});

	it("should end stdin and not kill a StudioMCP that exits", async ({ expect }) => {
		expect.assertions(2);

		const { client, fake } = await connectAsync({ onTool: () => ({ text: "" }) });
		await client.closeAsync();

		expect(fake.child.stdin.writableEnded).toBeTrue();
		expect(fake.child.kills).toStrictEqual([]);
	});

	it("should leave no timer behind once StudioMCP exits within the grace", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { client } = await connectAsync({ onTool: () => ({ text: "" }) });
		useFakeTimeouts(onTestFinished);
		await client.closeAsync();

		expect(vi.getTimerCount()).toBe(0);
	});

	it("should not end stdin of a StudioMCP that already exited", async ({ expect }) => {
		expect.assertions(1);

		const { client, fake } = await connectAsync({ onTool: () => ({ text: "" }) });
		fake.child.emit("close", 1);
		await client.closeAsync();

		expect(fake.child.stdin.writableEnded).toBeFalse();
	});

	it("should stop waiting and not kill when StudioMCP fails during the close grace", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { client, fake } = await connectLingeringAsync(onTestFinished);
		let isClosed = false;
		void client.closeAsync().then(() => {
			isClosed = true;
		});
		fake.child.emit("error", new Error("pipe broke"));
		await vi.advanceTimersByTimeAsync(0);

		expect(isClosed).toBeTrue();
		expect(fake.child.kills).toStrictEqual([]);
	});

	it("should send SIGTERM to a StudioMCP that outlives the close grace", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { client, fake } = await connectLingeringAsync(onTestFinished);
		const closing = client.closeAsync();
		await vi.advanceTimersByTimeAsync(1999);

		expect(fake.child.kills).toHaveLength(0);

		await vi.advanceTimersByTimeAsync(1);
		await closing;
		await client.closeAsync();

		expect(fake.child.kills).toStrictEqual(["SIGTERM"]);
	});

	it("should force-kill and let go of a StudioMCP that ignores SIGTERM", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const { client, fake } = await connectAsync({
			ignoresKill: true,
			ignoreStdinEnd: true,
			onTool: () => ({ text: "" }),
		});
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});
		const closing = client.closeAsync();
		await vi.advanceTimersByTimeAsync(4000);
		await closing;

		expect(fake.child.kills).toStrictEqual(["SIGTERM", "SIGKILL"]);
		expect(
			[fake.child.stdin, fake.child.stdout, fake.child.stderr].map(
				({ destroyed }) => destroyed,
			),
		).toStrictEqual([true, true, true]);
		expect(fake.child.isUnreferenced).toBeTrue();
	});
});
