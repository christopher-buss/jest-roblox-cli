import { EventEmitter } from "node:events";
import { describe, it, type TestContext, vi } from "vitest";

import type { StudioHostMessage } from "../../../../studio-host/messages.ts";
import type { ClientSideChannel } from "../../../../studio-host/protocol.ts";
import { HostReplies } from "./host-replies.ts";

const TIMEOUT_MS = 1000;

interface ChannelEvents {
	close: [];
	message: [StudioHostMessage];
}

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function fakeChannel() {
	const events = new EventEmitter<ChannelEvents>();
	const channel = {
		close: () => {
			events.emit("close");
		},
		destroy: vi.fn<() => void>(),
		onClose: (listener) => {
			events.on("close", listener);
		},
		onMessage: (listener) => {
			events.on("message", listener);
		},
		send: () => {},
	} satisfies ClientSideChannel;
	return { channel, events };
}

describe(HostReplies, () => {
	it("should hand out replies in order, queued or awaited", async ({ expect }) => {
		expect.assertions(2);

		const { channel, events } = fakeChannel();
		const replies = new HostReplies(channel);
		events.emit("message", { type: "ready" });

		await expect(replies.nextAsync(TIMEOUT_MS)).resolves.toStrictEqual({ type: "ready" });

		const pending = replies.nextAsync(TIMEOUT_MS);
		events.emit("message", { type: "started" });

		await expect(pending).resolves.toStrictEqual({ type: "started" });
	});

	it("should throw the host's error reply", async ({ expect }) => {
		expect.assertions(1);

		const { channel, events } = fakeChannel();
		const replies = new HostReplies(channel);
		events.emit("message", { message: "bad token", type: "error" });

		await expect(replies.nextAsync(TIMEOUT_MS)).rejects.toThrow("bad token");
	});

	it("should fail every wait after close", async ({ expect }) => {
		expect.assertions(2);

		const { channel } = fakeChannel();
		const replies = new HostReplies(channel);
		channel.close();

		await expect(replies.nextAsync(TIMEOUT_MS)).rejects.toThrow(
			"studio-host closed the connection.",
		);
		await expect(replies.nextAsync(TIMEOUT_MS)).rejects.toThrow(
			"studio-host closed the connection.",
		);
	});

	it("should fail a wait the host does not answer in time", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { channel, events } = fakeChannel();
		const replies = new HostReplies(channel);
		const pending = replies.nextAsync(TIMEOUT_MS);
		vi.advanceTimersByTime(TIMEOUT_MS);
		events.emit("message", { type: "ready" });

		await expect(pending).rejects.toThrow("studio-host sent no reply within 1000ms.");
	});

	it("should queue nothing once stopped, a close included", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { channel, events } = fakeChannel();
		const replies = new HostReplies(channel);
		replies.stop();
		events.emit("message", { type: "ready" });
		channel.close();
		const pending = replies.nextAsync(TIMEOUT_MS);
		vi.advanceTimersByTime(TIMEOUT_MS);

		await expect(pending).rejects.toThrow("studio-host sent no reply within 1000ms.");
	});
});
