import { duplexPair } from "node:stream";
import { describe, it, vi } from "vitest";

import type { StudioHostClientMessage, StudioHostMessage } from "./messages.ts";
import {
	clientChannel,
	defaultStudioHostTokenFile,
	hostChannel,
	isSignInEvent,
	studioHostPipePath,
} from "./protocol.ts";

async function settleAsync(): Promise<void> {
	await new Promise((resolve) => {
		setImmediate(resolve);
	});
}

function connectedChannels() {
	const [hostEnd, clientEnd] = duplexPair();
	const host = hostChannel(hostEnd);
	const client = clientChannel(clientEnd);
	const received: Array<StudioHostClientMessage> = [];
	host.onMessage((message) => {
		received.push(message);
	});
	const replies = vi.fn<(message: unknown) => void>();
	client.onMessage(replies);
	return { client, clientEnd, host, received, replies };
}

describe("protocol", () => {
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

	describe(isSignInEvent, () => {
		it.for([
			[{ code: "42V7DB", expiresAt: 1, type: "sign-in-code" }, true],
			[{ type: "expired" }, true],
			[{ type: "signed-in" }, true],
			[{ type: "timed-out" }, true],
			[{ type: "started" }, false],
		] as const satisfies ReadonlyArray<readonly [StudioHostMessage, boolean]>)(
			"should tell whether %o is a sign-in event",
			([message, expected], { expect }) => {
				expect.assertions(1);

				expect(isSignInEvent(message)).toBe(expected);
			},
		);
	});

	describe(hostChannel, () => {
		it("should read a hello without a protocol number as protocol 1", async ({ expect }) => {
			expect.assertions(1);

			const { clientEnd, received } = connectedChannels();
			clientEnd.write('{"token":"t","type":"hello","version":"0.5.1"}\n');
			await settleAsync();

			expect(received).toStrictEqual([
				{ protocol: 1, token: "t", type: "hello", version: "0.5.1" },
			]);
		});

		it("should pass messages both ways, split across chunks", async ({ expect }) => {
			expect.assertions(2);

			const { clientEnd, host, received, replies } = connectedChannels();
			clientEnd.write('{"type":"pre');
			clientEnd.write('pare"}\n{"type":"kill"}\n');
			host.send({ type: "ready" });
			await settleAsync();

			expect(received).toStrictEqual([{ type: "prepare" }, { type: "kill" }]);
			expect(replies).toHaveBeenCalledExactlyOnceWith({ type: "ready" });
		});

		it("should pass a sign-in and its replies", async ({ expect }) => {
			expect.assertions(2);

			const { client, host, received, replies } = connectedChannels();
			client.send({ type: "sign-in" });
			host.send({ code: "42V7DB", expiresAt: 5, type: "sign-in-code" });
			host.send({ type: "signed-in" });
			host.send({ type: "expired" });
			host.send({ type: "timed-out" });
			await settleAsync();

			expect(received).toStrictEqual([{ type: "sign-in" }]);
			expect(replies.mock.calls).toStrictEqual([
				[{ code: "42V7DB", expiresAt: 5, type: "sign-in-code" }],
				[{ type: "signed-in" }],
				[{ type: "expired" }],
				[{ type: "timed-out" }],
			]);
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

		it.for([
			["in one chunk", [`{"type":"kill","pad":"${"x".repeat(64 * 1024)}"}\n`]],
			["across chunks", ["x".repeat(40 * 1024), "x".repeat(40 * 1024)]],
			["after a line", ['{"type":"kill"}\n', "x".repeat(65 * 1024)]],
		] as const)(
			"should close the connection on a line over the limit %s",
			async ([, chunks], { expect }) => {
				expect.assertions(2);

				const { clientEnd, host, received } = connectedChannels();
				const closed = vi.fn<() => void>();
				host.onClose(closed);
				for (const chunk of chunks) {
					clientEnd.write(chunk);
					await settleAsync();
				}

				expect(received.filter((message) => message.type !== "kill")).toBeEmpty();
				expect(closed).toHaveBeenCalledOnce();
			},
		);

		it("should take long lines once the limit is raised", async ({ expect }) => {
			expect.assertions(2);

			const { clientEnd, host, received } = connectedChannels();
			const closed = vi.fn<() => void>();
			host.onClose(closed);
			host.markGreeted();
			clientEnd.write(`{"type":"kill","pad":"${"x".repeat(64 * 1024)}`);
			clientEnd.write(`${"x".repeat(64 * 1024)}"}\n`);
			await settleAsync();

			expect(received.map((message) => message.type)).toStrictEqual(["kill"]);
			expect(closed).not.toHaveBeenCalled();
		});

		it("should end its side after the error, so the error reaches the run", async ({
			expect,
		}) => {
			expect.assertions(3);

			const [hostEnd, clientEnd] = duplexPair();
			const host = hostChannel(hostEnd);
			host.markGreeted();
			const data: Array<string> = [];
			clientEnd.setEncoding("utf8");
			clientEnd.on("data", (chunk: string) => {
				data.push(chunk);
			});
			clientEnd.write("not json\n");
			await settleAsync();

			expect(data.join("")).toContain('"type":"error"');
			expect(hostEnd.writableEnded).toBe(true);
			expect(hostEnd.destroyed).toBe(false);
		});

		it("should close the client connection on a line it cannot read", async ({ expect }) => {
			expect.assertions(2);

			const [hostEnd, clientEnd] = duplexPair();
			const client = clientChannel(clientEnd);
			const listener = vi.fn<(message: unknown) => void>();
			client.onMessage(listener);
			const closed = vi.fn<() => void>();
			client.onClose(closed);
			hostEnd.write("not json\n");
			await settleAsync();

			expect(listener).not.toHaveBeenCalled();
			expect(closed).toHaveBeenCalledOnce();
		});

		it.for([
			["not json\n", "a message"],
			['{"type":"run","command":"calc.exe"}\n', "a run message"],
			['{"type":"Run Now"}\n', "a message"],
			[
				`${JSON.stringify({ headed: false, hidden: true, place: "", placeExtension: ".exe", runScript: "", runScriptLabel: "", type: "launch" })}\n`,
				"a launch message",
			],
		] as const)(
			"should answer %j after the hello with one error that names %s",
			async ([line, kind], { expect }) => {
				expect.assertions(3);

				const { clientEnd, host, received, replies } = connectedChannels();
				const closed = vi.fn<() => void>();
				host.onClose(closed);
				host.markGreeted();
				clientEnd.write(line);
				clientEnd.write(line);
				clientEnd.write('{"type":"kill"}\n');
				await settleAsync();
				clientEnd.end();
				await settleAsync();

				expect(received).toBeEmpty();
				expect(replies.mock.calls).toStrictEqual([
					[
						{
							message: `studio-host: this run sent ${kind} that the host cannot read. Run the same jest-roblox version on both.`,
							type: "error",
						},
					],
				]);
				expect(closed).toHaveBeenCalledOnce();
			},
		);

		it.for([".exe", "rbxl", ".RBXL"])(
			"should close the connection on a launch of a %s place",
			async (placeExtension, { expect }) => {
				expect.assertions(1);

				const { clientEnd, received } = connectedChannels();
				clientEnd.write(
					`${JSON.stringify({ headed: false, hidden: true, place: "", placeExtension, runScript: "", runScriptLabel: "", type: "launch" })}\n`,
				);
				await settleAsync();

				expect(received).toBeEmpty();
			},
		);

		it("should close the connection on a place that is not base64", async ({ expect }) => {
			expect.assertions(1);

			const { clientEnd, received } = connectedChannels();
			clientEnd.write(
				`${JSON.stringify({ headed: false, hidden: true, place: "not base64!", placeExtension: ".rbxl", runScript: "", runScriptLabel: "", type: "launch" })}\n`,
			);
			await settleAsync();

			expect(received).toBeEmpty();
		});

		it("should take a line at the length limit after another line", async ({ expect }) => {
			expect.assertions(2);

			const { clientEnd, host, received } = connectedChannels();
			const closed = vi.fn<() => void>();
			host.onClose(closed);
			const head = '{"type":"kill","pad":"';
			const atLimit = `${head}${"x".repeat(64 * 1024 - head.length - 2)}"}`;
			clientEnd.write(
				`{"type":"kill"}\n${atLimit}\n{"type":"kill"}\n${"x".repeat(64 * 1024)}`,
			);
			await settleAsync();

			expect(received.map((message) => message.type)).toStrictEqual(["kill", "kill", "kill"]);
			expect(closed).not.toHaveBeenCalled();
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
});
