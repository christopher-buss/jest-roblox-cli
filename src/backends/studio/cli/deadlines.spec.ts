import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromPartial } from "@total-typescript/shoehorn";

import * as path from "node:path";
import { describe, it, vi } from "vitest";
import type { WebSocket } from "ws";

import { MockWebSocket } from "#test/helpers/unit/mock-web-socket.ts";
import {
	OUTPUT_FILE,
	STUDIO_LOG,
	STUDIO_LOGS,
	useFakeTimeouts,
} from "#test/helpers/unit/studio-cli-logs.ts";
import { GAME_OUTPUT_FLUSH_PREFIX } from "../../../protocol/game-output.ts";
import { startNilReturnRelay, startRunDeadlines } from "./deadlines.ts";

function deadlines({ bootTimeout = 100 } = {}) {
	const { fileSystem, volume } = createMemoryFileSystem();
	const onExpired = vi.fn<(error: Error) => void>();
	const onStarted = vi.fn<() => void>();
	const started = startRunDeadlines({
		bootTimeout,
		fileSystem,
		onExpired,
		onStarted,
		outputFile: OUTPUT_FILE,
		studioLog: STUDIO_LOG,
		timeout: 40,
	});
	return { onExpired, onStarted, started, volume };
}

function expiredMessage(onExpired: ReturnType<typeof deadlines>["onExpired"]): string {
	return onExpired.mock.calls[0]![0].message;
}

describe(startRunDeadlines, () => {
	it("should quote Studio's own log when the run never starts", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { onExpired, volume } = deadlines({ bootTimeout: 40 });
		volume.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
		volume.writeFileSync(
			OUTPUT_FILE,
			[
				"discarded oldest line",
				..."line 1\nline 2\nline 3\nline 4\nline 5\n  line 6  ".split("\n"),
				"  ",
				..."line 7\nline 8\nline 9\nline 10\nline 11\nline 12".split("\n"),
				"x".repeat(300),
				"x".repeat(301),
				"final line",
				`2026-12-16T01:00:00Z [FLog::Output] ${GAME_OUTPUT_FLUSH_PREFIX}unique`,
			].join("\r\n"),
		);
		vi.advanceTimersByTime(40);

		expect(expiredMessage(onExpired)).toBe(
			[
				"studio-cli: Studio did not start the run within 40ms.",
				"  Probable cause: Studio is not logged in. Open Roblox Studio, log in, then run again.",
				"  On a slow machine, set JEST_ROBLOX_STUDIO_BOOT_TIMEOUT to allow a slower boot.",
				`  Studio log: ${OUTPUT_FILE}`,
				"  Last lines Studio logged:",
				...Array.from({ length: 12 }, (_, index) => `    line ${String(index + 1)}`),
				`    ${"x".repeat(300)}`,
				`    ${"x".repeat(300)}…`,
				"    final line",
			].join("\n"),
		);
	});

	it("should quote the log Studio wrote for this launch", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { onExpired, started, volume } = deadlines();
		const ownLog = path.join(STUDIO_LOGS, "0.750_Studio_A1_last.log");
		volume.mkdirSync(STUDIO_LOGS, { recursive: true });
		volume.writeFileSync(
			ownLog,
			`--runScriptFile ${STUDIO_LOG.runScriptFile}\n[FLog::Output] About to exit application due to update.\n`,
		);
		started.markStarted();
		vi.advanceTimersByTime(40);

		expect(expiredMessage(onExpired)).toBe(
			[
				"studio-cli: Studio run timed out after 40ms.",
				`  Studio log: ${OUTPUT_FILE}`,
				`  Studio's own log: ${ownLog}`,
				"  Last lines in Studio's own log:",
				`    --runScriptFile ${STUDIO_LOG.runScriptFile}`,
				"    [FLog::Output] About to exit application due to update.",
			].join("\n"),
		);
	});

	it("should not restart the run timeout on a repeated start", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimeouts(onTestFinished);
		const { onExpired, onStarted, started } = deadlines();
		started.markStarted();
		vi.advanceTimersByTime(30);
		started.markStarted();
		vi.advanceTimersByTime(10);

		expect(onStarted).toHaveBeenCalledOnce();
		expect(expiredMessage(onExpired)).toBe(
			`studio-cli: Studio run timed out after 40ms.\n  Studio log: ${OUTPUT_FILE}`,
		);
	});

	it("should restart the boot deadline while Studio boots", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimeouts(onTestFinished);
		const { onExpired, started } = deadlines({ bootTimeout: 100 });
		vi.advanceTimersByTime(90);
		started.restartBoot("0.751.0.7511587");
		vi.advanceTimersByTime(99);

		expect(onExpired).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);

		expect(expiredMessage(onExpired)).toBe(
			`studio-cli: Studio exited to install version 0.751.0.7511587, and the updated Studio did not start the run within 100ms.\n  Studio log: ${OUTPUT_FILE}`,
		);
	});

	it("should not restart the boot deadline after the run started", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { onExpired, started } = deadlines();
		started.markStarted();
		started.restartBoot(undefined);
		vi.advanceTimersByTime(40);

		expect(expiredMessage(onExpired)).toStartWith(
			"studio-cli: Studio run timed out after 40ms.",
		);
	});

	it("should arm nothing after it is cleared", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		useFakeTimeouts(onTestFinished);
		const { onExpired, started } = deadlines();
		started.clear();
		started.markStarted();

		expect(vi.getTimerCount()).toBe(0);
		expect(onExpired).not.toHaveBeenCalled();
	});
});

function relay(pluginKey?: string) {
	const { fileSystem } = createMemoryFileSystem();
	const onExpired = vi.fn<(error: Error) => void>();
	const nilRelay = startNilReturnRelay({
		fileSystem,
		onExpired,
		outputFile: OUTPUT_FILE,
		pluginKey,
		requestId: "request-1",
		studioLog: STUDIO_LOG,
	});
	return { nilRelay, onExpired };
}

function pluginSocket(): MockWebSocket & WebSocket {
	return fromPartial(new MockWebSocket());
}

describe(startNilReturnRelay, () => {
	it("should relay the nil return to a plugin that connected before it", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { nilRelay } = relay();
		const socket = pluginSocket();
		nilRelay.onPluginReady(socket);
		nilRelay.onNilReturn();

		expect(socket.send).toHaveBeenCalledExactlyOnceWith(
			JSON.stringify({ requestId: "request-1", type: "nilRelay" }),
		);
	});

	it("should arm one plugin wait however many nil returns arrive", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { nilRelay } = relay();
		nilRelay.onNilReturn();
		nilRelay.onNilReturn();

		expect(vi.getTimerCount()).toBe(1);
	});

	it("should name the plugin key no copy answered for", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { nilRelay, onExpired } = relay("1.2.3-abcdef01");
		nilRelay.onNilReturn();
		vi.runAllTimers();

		expect(onExpired.mock.calls[0]![0].message).toContain(
			"No copy of the Studio plugin 1.2.3-abcdef01 answered",
		);
	});

	it("should name a play server that never ran as a cause", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		useFakeTimeouts(onTestFinished);
		const { nilRelay, onExpired } = relay("1.2.3-abcdef01");
		nilRelay.onNilReturn();
		vi.runAllTimers();

		expect(onExpired.mock.calls[0]![0].message).toContain(
			"the play server never started running",
		);
	});
});
