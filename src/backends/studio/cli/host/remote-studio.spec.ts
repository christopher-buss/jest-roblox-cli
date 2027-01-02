import { EventEmitter } from "node:events";
import { describe, it, type TestContext, vi } from "vitest";

import type { ClientSideChannel } from "../../../../studio-host/protocol.ts";
import { dropWhenSilent } from "./remote-studio.ts";

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function fakeChannel() {
	const closed = new EventEmitter<{ close: [] }>();
	const destroy = vi.fn<() => void>();
	const channel = {
		close: () => {
			closed.emit("close");
		},
		destroy,
		onClose: (listener) => {
			closed.on("close", listener);
		},
		onMessage: () => {},
		send: () => {},
	} satisfies ClientSideChannel;
	return { channel, destroy };
}

describe(dropWhenSilent, () => {
	it("should destroy the channel once the wait ends", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimers(onTestFinished);
		const { channel, destroy } = fakeChannel();
		dropWhenSilent(channel, 500);
		vi.advanceTimersByTime(499);

		expect(destroy).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);

		expect(destroy).toHaveBeenCalledOnce();
	});

	it("should leave a channel that closes in time", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimers(onTestFinished);
		const { channel, destroy } = fakeChannel();
		dropWhenSilent(channel, 500);
		channel.close();
		vi.advanceTimersByTime(500);

		expect(destroy).not.toHaveBeenCalled();
	});
});
