import { duplexPair } from "node:stream";
import { describe, it, vi } from "vitest";

import {
	clientChannel,
	defaultStudioHostTokenFile,
	hostChannel,
	type StudioHostClientMessage,
	studioHostPipePath,
} from "./protocol.ts";

async function settleAsync(): Promise<void> {
	await new Promise((resolve) => {
		setImmediate(resolve);
	});
}

describe(studioHostPipePath, () => {
	it.for([
		[undefined, String.raw`\\.\pipe\jest-roblox-studio-host`],
		["", String.raw`\\.\pipe\jest-roblox-studio-host`],
		["ci-studio", String.raw`\\.\pipe\ci-studio`],
		[String.raw`\\.\pipe\other`, String.raw`\\.\pipe\other`],
	] as const)("should resolve %j to %j", ([name, expected], { expect }) => {
		expect.assertions(1);

		expect(studioHostPipePath(name)).toBe(expected);
	});
});

describe(defaultStudioHostTokenFile, () => {
	it("should keep the token under ProgramData", ({ expect }) => {
		expect.assertions(3);

		expect(defaultStudioHostTokenFile({ ProgramData: "" })).toBe(
			String.raw`C:\ProgramData\jest-roblox\studio-host.token`,
		);
		expect(defaultStudioHostTokenFile({ ProgramData: String.raw`D:\Data` })).toBe(
			String.raw`D:\Data\jest-roblox\studio-host.token`,
		);
		expect(defaultStudioHostTokenFile({})).toBe(
			String.raw`C:\ProgramData\jest-roblox\studio-host.token`,
		);
	});
});

describe(hostChannel, () => {
	it("should pass messages both ways, split across chunks", async ({ expect }) => {
		expect.assertions(2);

		const [hostEnd, clientEnd] = duplexPair();
		const host = hostChannel(hostEnd);
		const client = clientChannel(clientEnd);
		const received: Array<StudioHostClientMessage> = [];
		host.onMessage((message) => {
			received.push(message);
		});
		const replies = vi.fn<(message: unknown) => void>();
		client.onMessage(replies);
		clientEnd.write('{"type":"pre');
		clientEnd.write('pare"}\n{"type":"kill"}\n');
		host.send({ type: "ready" });
		await settleAsync();

		expect(received).toStrictEqual([{ type: "prepare" }, { type: "kill" }]);
		expect(replies).toHaveBeenCalledExactlyOnceWith({ type: "ready" });
	});

	it.for([
		["a malformed line", "not json\n"],
		["an unknown message", '{"type":"run","command":"calc.exe"}\n'],
		["an oversized line", "x".repeat(70 * 1024)],
	] as const)("should close the connection on %s", async ([, line], { expect }) => {
		expect.assertions(2);

		const [hostEnd, clientEnd] = duplexPair();
		const host = hostChannel(hostEnd);
		const listener = vi.fn<(message: unknown) => void>();
		host.onMessage(listener);
		const closed = vi.fn<() => void>();
		host.onClose(closed);
		clientEnd.write(line);
		await settleAsync();

		expect(listener).not.toHaveBeenCalled();
		expect(closed).toHaveBeenCalledOnce();
	});

	it("should keep a partial line at the length limit open", async ({ expect }) => {
		expect.assertions(1);

		const [hostEnd, clientEnd] = duplexPair();
		const host = hostChannel(hostEnd);
		const closed = vi.fn<() => void>();
		host.onClose(closed);
		clientEnd.write("x".repeat(64 * 1024));
		await settleAsync();

		expect(closed).not.toHaveBeenCalled();
	});

	it("should stay open when it sends after ending its side", async ({ expect }) => {
		expect.assertions(1);

		const [hostEnd] = duplexPair();
		const host = hostChannel(hostEnd);
		const closed = vi.fn<() => void>();
		host.onClose(closed);
		host.close();
		host.send({ type: "ready" });
		await settleAsync();

		expect(closed).not.toHaveBeenCalled();
	});

	it("should close the connection on a socket error", async ({ expect }) => {
		expect.assertions(1);

		const [hostEnd] = duplexPair();
		const host = hostChannel(hostEnd);
		const closed = vi.fn<() => void>();
		host.onClose(closed);
		hostEnd.emit("error", new Error("broken pipe"));
		await settleAsync();

		expect(closed).toHaveBeenCalledOnce();
	});

	it("should drop sends after the connection closes", async ({ expect }) => {
		expect.assertions(1);

		const [hostEnd, clientEnd] = duplexPair();
		const host = hostChannel(hostEnd);
		const client = clientChannel(clientEnd);
		const replies = vi.fn<(message: unknown) => void>();
		client.onMessage(replies);
		hostEnd.destroy();
		host.send({ type: "ready" });
		host.close();
		await settleAsync();

		expect(replies).not.toHaveBeenCalled();
	});
});
