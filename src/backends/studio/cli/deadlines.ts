import type { Except } from "type-fest";
import type { WebSocket } from "ws";

import { isGameOutputFlushMarker } from "../../../protocol/game-output.ts";
import { encodeNilRelayFrame, NIL_RETURN_PLUGIN_WAIT_MS } from "../../../protocol/studio.ts";
import type { FileSystem } from "../../../utils/file-system.ts";
import type { StudioCliProcess } from "./cli-types.ts";

export const BOOT_TIMEOUT_ENV = "JEST_ROBLOX_STUDIO_BOOT_TIMEOUT";

export const DEFAULT_BOOT_WATCH_MS = 45_000;

const LOG_LINE_SPLIT_PATTERN = /\r?\n/u;

const STUDIO_LOG_TAIL = 15;

const STUDIO_LOG_LINE_LIMIT = 300;

const STUDIO_EXIT_GRACE_MS = 2000;

const NIL_RETURN_HEADLINE =
	"studio-cli: ExecuteRunModeAsync ended the test session early (it returned nil), " +
	`and no run-mode plugin took the run over within ${NIL_RETURN_PLUGIN_WAIT_MS.toString()}ms.`;

export interface ResultDeadline {
	bootTimeout: number;
	onStarted: () => void;
	outputFile: string;
	timeout: number;
}

export interface NilReturnRelay {
	clear: () => void;
	onNilReturn: () => void;
	onPluginReady: (socket: WebSocket) => void;
}

interface NilReturnRelayOptions extends Pick<ResultDeadline, "outputFile"> {
	fileSystem: FileSystem;
	onExpired: (error: Error) => void;
	pluginKey: string | undefined;
	requestId: string;
}

export function startRunDeadlines({
	bootTimeout,
	fileSystem,
	onExpired,
	onStarted,
	outputFile,
	timeout,
}: ResultDeadline & {
	fileSystem: FileSystem;
	onExpired: (error: Error) => void;
}): {
	clear: () => void;
	markStarted: () => void;
} {
	function arm(ms: number, headline: string): NodeJS.Timeout {
		return setTimeout(() => {
			onExpired(unansweredError({ fileSystem, headline, outputFile }));
		}, ms);
	}

	let isBooting = true;
	let timer = arm(bootTimeout, bootTimeoutHeadline(bootTimeout));

	return {
		clear: () => {
			isBooting = false;
			clearTimeout(timer);
		},
		markStarted: () => {
			if (!isBooting) {
				return;
			}

			isBooting = false;
			clearTimeout(timer);
			onStarted();
			timer = arm(timeout, `studio-cli: Studio run timed out after ${timeout.toString()}ms.`);
		},
	};
}

export function startNilReturnRelay({
	onExpired,
	requestId,
	...unanswered
}: NilReturnRelayOptions): NilReturnRelay {
	// Remove the nil relay once Roblox fixes
	// https://devforum.roblox.com/t/executerunmodeasync-returns-nil-when-called-from-task-runscript-before-the-place-reaches-placeidle/4921336
	const pluginSockets = new Set<WebSocket>();
	let timer: NodeJS.Timeout | undefined;

	function relayTo(socket: WebSocket): void {
		socket.send(encodeNilRelayFrame(requestId));
		clearTimeout(timer);
	}

	return {
		clear: () => {
			clearTimeout(timer);
		},
		onNilReturn: () => {
			if (timer !== undefined) {
				return;
			}

			timer = setTimeout(() => {
				onExpired(nilReturnError(unanswered));
			}, NIL_RETURN_PLUGIN_WAIT_MS);
			for (const socket of pluginSockets) {
				relayTo(socket);
			}
		},
		onPluginReady: (socket) => {
			pluginSockets.add(socket);
			if (timer !== undefined) {
				relayTo(socket);
			}
		},
	};
}

export function startProcessWatch({
	child,
	fileSystem,
	onExpired,
	outputFile,
}: Pick<ResultDeadline, "outputFile"> & {
	child: StudioCliProcess;
	fileSystem: FileSystem;
	onExpired: (error: Error) => void;
}): {
	clear: () => void;
} {
	let isCleared = false;
	let timer: NodeJS.Timeout | undefined;
	child.onError((error) => {
		onExpired(new Error(error.message, { cause: error }));
	});
	child.onExit(() => {
		if (isCleared) {
			return;
		}

		timer = setTimeout(() => {
			const headline = "studio-cli: Studio exited before it sent a result.";
			onExpired(unansweredError({ fileSystem, headline, outputFile }));
		}, STUDIO_EXIT_GRACE_MS);
	});

	return {
		clear: () => {
			isCleared = true;
			clearTimeout(timer);
		},
	};
}

function readStudioLogTail(fileSystem: FileSystem, outputFile: string): Array<string> {
	let contents;
	try {
		contents = fileSystem.readFileSync(outputFile, "utf-8");
	} catch {
		return [];
	}

	return contents
		.split(LOG_LINE_SPLIT_PATTERN)
		.map((line) => line.trim())
		.filter((line) => line !== "" && !isGameOutputFlushMarker(line))
		.slice(-STUDIO_LOG_TAIL)
		.map((line) => {
			return line.length > STUDIO_LOG_LINE_LIMIT
				? `${line.slice(0, STUDIO_LOG_LINE_LIMIT)}…`
				: line;
		});
}

function unansweredError({
	fileSystem,
	headline,
	outputFile,
}: {
	fileSystem: FileSystem;
	headline: string;
	outputFile: string;
}): Error {
	const lines = [headline, `  Studio log: ${outputFile}`];
	const tail = readStudioLogTail(fileSystem, outputFile);
	if (tail.length > 0) {
		lines.push("  Last lines Studio logged:");
		for (const line of tail) {
			lines.push(`    ${line}`);
		}
	}

	return new Error(lines.join("\n"));
}

function bootTimeoutHeadline(bootTimeout: number): string {
	return [
		`studio-cli: Studio did not start the run within ${bootTimeout.toString()}ms.`,
		"  Probable cause: Studio is not logged in. Open Roblox Studio, log in, then run again.",
		`  On a slow machine, set ${BOOT_TIMEOUT_ENV} to allow a slower boot.`,
	].join("\n");
}

function nilReturnError({
	pluginKey,
	...unanswered
}: Except<NilReturnRelayOptions, "onExpired" | "requestId">): Error {
	const headline =
		pluginKey === undefined
			? NIL_RETURN_HEADLINE
			: `${NIL_RETURN_HEADLINE}\n  No copy of the Studio plugin ${pluginKey} answered: it did not load, Studio refused it a socket, or the play server never started running.`;
	return unansweredError({ ...unanswered, headline });
}
