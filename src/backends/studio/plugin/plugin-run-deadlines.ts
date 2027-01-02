import { type } from "arktype";
import type buffer from "node:buffer";
import type { WebSocket, WebSocketServer } from "ws";

import { pluginReadyFrameSchema } from "../../../protocol/backends/studio.ts";
import { BOOT_TIMEOUT_ENV } from "../boot-timeout.ts";
import { bootCapMs } from "../cli/watch/boot-watch.ts";

export interface RunLimits {
	bootTimeout: number;
	timeout: number;
}

interface RunDeadlineOptions extends RunLimits {
	onExpired: (error: Error) => void;
	requestId: string;
	wss: WebSocketServer;
}

export function startRunDeadlines({
	bootTimeout,
	onExpired,
	requestId,
	timeout,
	wss,
}: RunDeadlineOptions): () => void {
	const setupLimit = bootCapMs(bootTimeout) + timeout;
	let timer: NodeJS.Timeout | undefined = arm(setupLimit, setupHeadline(setupLimit));

	function arm(ms: number, message: string): NodeJS.Timeout {
		return setTimeout(() => {
			clear();
			onExpired(new Error(message));
		}, ms);
	}

	function watchPlayServer(playServer: WebSocket): void {
		playServer.on("message", (data: buffer.Buffer) => {
			if (timer === undefined || !isReadyReport(data, requestId)) {
				return;
			}

			clearTimeout(timer);
			timer = arm(timeout, "Timed out waiting for the Studio plugin to return results");
		});
	}

	function clear(): void {
		clearTimeout(timer);
		timer = undefined;
		wss.off("connection", watchPlayServer);
	}

	wss.on("connection", watchPlayServer);
	return clear;
}

function setupHeadline(setupLimit: number): string {
	return [
		`Studio setup timed out: the play server did not report that it was ready for tests, and sent no result, within ${setupLimit.toString()}ms of the start of the run.`,
		`  On a slow machine, set ${BOOT_TIMEOUT_ENV} to allow a slower setup.`,
		"  A Studio plugin older than this CLI does not report it: update the jest-roblox Studio plugin.",
	].join("\n");
}

function isReadyReport(data: buffer.Buffer, requestId: string): boolean {
	let raw: JSONValue;
	try {
		raw = JSON.parse(data.toString());
	} catch {
		return false;
	}

	const frame = pluginReadyFrameSchema(raw);
	return !(frame instanceof type.errors) && frame.requestId === requestId;
}
