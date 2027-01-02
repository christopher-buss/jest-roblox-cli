import { fromPartial } from "@total-typescript/shoehorn";

import { Buffer } from "node:buffer";
import { describe, it, type TestContext, vi } from "vitest";

import { MockWebSocketServer } from "#test/helpers/unit/mock-web-socket-server.ts";
import { MockWebSocket } from "#test/helpers/unit/mock-web-socket.ts";
import { startRunDeadlines } from "./plugin-run-deadlines.ts";

const TIMEOUT = 10_000;
const SETUP_LIMIT = 3 * 1000 + TIMEOUT;
const RUN_TIMED_OUT = "Timed out waiting for the Studio plugin to return results";

function startWatch(onTestFinished: TestContext["onTestFinished"]) {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const wss = new MockWebSocketServer({ port: 0 });
	const listeners = wss.listenerCount("connection");
	const expired = vi.fn<(error: Error) => void>();
	const clear = startRunDeadlines({
		bootTimeout: 1000,
		onExpired: expired,
		requestId: "run-1",
		timeout: TIMEOUT,
		wss: fromPartial(wss),
	});

	function send(data: string, playServer = new MockWebSocket()): MockWebSocket {
		wss.emit("connection", playServer);
		playServer.emit("message", Buffer.from(data));
		return playServer;
	}

	return {
		clear,
		expired,
		isWatching: () => wss.listenerCount("connection") > listeners,
		reportReady: (requestId = "run-1") => {
			return send(JSON.stringify({ requestId, type: "pluginReady" }));
		},
		send,
	};
}

describe(startRunDeadlines, () => {
	it("should name the setup when the play server is never ready for tests", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const watch = startWatch(onTestFinished);
		vi.advanceTimersByTime(SETUP_LIMIT - 1);

		expect(watch.expired).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);

		expect(watch.expired).toHaveBeenCalledExactlyOnceWith(
			new Error(
				[
					`Studio setup timed out: the play server did not report that it was ready for tests, and sent no result, within ${SETUP_LIMIT.toString()}ms of the start of the run.`,
					"  On a slow machine, set JEST_ROBLOX_STUDIO_BOOT_TIMEOUT to allow a slower setup.",
					"  A Studio plugin older than this CLI does not report it: update the jest-roblox Studio plugin.",
				].join("\n"),
			),
		);
		expect(watch.isWatching()).toBe(false);
	});

	it("should start the run timeout when the play server is ready for tests", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const watch = startWatch(onTestFinished);
		vi.advanceTimersByTime(9000);
		watch.reportReady();
		vi.advanceTimersByTime(TIMEOUT - 1);

		expect(watch.expired).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);

		expect(watch.expired).toHaveBeenCalledExactlyOnceWith(new Error(RUN_TIMED_OUT));
		expect(watch.isWatching()).toBe(false);
	});

	it.for([
		[
			"a ready report for another run",
			JSON.stringify({ requestId: "run-2", type: "pluginReady" }),
		],
		["a ready report that names no run", JSON.stringify({ type: "pluginReady" })],
		["another frame of this run", JSON.stringify({ requestId: "run-1", type: "started" })],
		["a frame that is not JSON", "not json"],
	] as const)("should keep the setup limit after %s", ([, frame], { expect, onTestFinished }) => {
		expect.assertions(1);

		const watch = startWatch(onTestFinished);
		vi.advanceTimersByTime(9000);
		watch.send(frame);
		vi.advanceTimersByTime(SETUP_LIMIT - 9000);

		expect(watch.expired).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				message: expect.stringContaining("Studio setup timed out"),
			}),
		);
	});

	it("should stop both limits and the watch when the run ends", ({ expect, onTestFinished }) => {
		expect.assertions(3);

		const watch = startWatch(onTestFinished);
		watch.reportReady();
		watch.clear();

		expect(vi.getTimerCount()).toBe(0);
		expect(watch.isWatching()).toBe(false);

		vi.runAllTimers();

		expect(watch.expired).not.toHaveBeenCalled();
	});

	it("should start no run timeout for a ready report after the run ended", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const watch = startWatch(onTestFinished);
		const playServer = watch.send("not json");
		watch.clear();
		playServer.emit(
			"message",
			Buffer.from(JSON.stringify({ requestId: "run-1", type: "pluginReady" })),
		);

		expect(vi.getTimerCount()).toBe(0);
	});
});
