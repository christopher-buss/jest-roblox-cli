import type { Except } from "type-fest";
import type { WebSocket } from "ws";

import { isGameOutputFlushMarker } from "../../../protocol/game-output.ts";
import { encodeNilRelayFrame, NIL_RETURN_PLUGIN_WAIT_MS } from "../../../protocol/studio.ts";
import type { FileSystem } from "../../../utils/file-system.ts";
import { findStudioLog, type StudioLogSearch } from "./studio-log.ts";

export const BOOT_TIMEOUT_ENV = "JEST_ROBLOX_STUDIO_BOOT_TIMEOUT";

export const DEFAULT_BOOT_WATCH_MS = 45_000;

const LOG_LINE_SPLIT_PATTERN = /\r?\n/u;

const STUDIO_LOG_TAIL = 15;

const STUDIO_LOG_LINE_LIMIT = 300;

const NIL_RETURN_HEADLINE =
	"studio-cli: ExecuteRunModeAsync ended the test session early (it returned nil), " +
	`and no run-mode plugin took the run over within ${NIL_RETURN_PLUGIN_WAIT_MS.toString()}ms.`;

export interface ResultDeadline {
	bootTimeout: number;
	onStarted: () => void;
	outputFile: string;
	studioLog: StudioLogSearch;
	timeout: number;
}

export interface NilReturnRelay {
	clear: () => void;
	onNilReturn: () => void;
	onPluginReady: (socket: WebSocket) => void;
}

export type UnansweredLogs = Pick<ResultDeadline, "outputFile" | "studioLog">;

interface NilReturnRelayOptions extends UnansweredLogs {
	fileSystem: FileSystem;
	onExpired: (error: Error) => void;
	pluginKey: string | undefined;
	requestId: string;
}

export function expiryTimer({
	fileSystem,
	onExpired,
	...logs
}: UnansweredLogs & {
	fileSystem: FileSystem;
	onExpired: (error: Error) => void;
}): (ms: number, headline: string) => NodeJS.Timeout {
	return (ms, headline) => {
		return setTimeout(() => {
			onExpired(unansweredError({ ...logs, fileSystem, headline }));
		}, ms);
	};
}

export function updateTarget(version: string | undefined): string {
	return version === undefined ? "an update" : `version ${version}`;
}

export function startRunDeadlines({
	bootTimeout,
	fileSystem,
	onExpired,
	onStarted,
	timeout,
	...logs
}: ResultDeadline & {
	fileSystem: FileSystem;
	onExpired: (error: Error) => void;
}): {
	clear: () => void;
	markStarted: () => void;
	restartBoot: (version: string | undefined) => void;
} {
	const arm = expiryTimer({ ...logs, fileSystem, onExpired });
	const bootHeadline = bootTimeoutHeadline(bootTimeout);
	let isBooting = true;
	let timer = arm(bootTimeout, bootHeadline);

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
		restartBoot: (version) => {
			if (!isBooting) {
				return;
			}

			clearTimeout(timer);
			timer = arm(bootTimeout, updateBootHeadline(version, bootTimeout));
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

function readOutputLog(fileSystem: FileSystem, outputFile: string): string {
	try {
		return fileSystem.readFileSync(outputFile, "utf-8");
	} catch {
		return "";
	}
}

function logTail(contents: string): Array<string> {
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

function pushTail(lines: Array<string>, { label, text }: { label: string; text: string }): void {
	const tail = logTail(text);
	if (tail.length === 0) {
		return;
	}

	lines.push(label);
	for (const line of tail) {
		lines.push(`    ${line}`);
	}
}

function unansweredError({
	fileSystem,
	headline,
	outputFile,
	studioLog,
}: UnansweredLogs & {
	fileSystem: FileSystem;
	headline: string;
}): Error {
	const lines = [headline, `  Studio log: ${outputFile}`];
	pushTail(lines, {
		label: "  Last lines Studio logged:",
		text: readOutputLog(fileSystem, outputFile),
	});
	const ownLog = findStudioLog(fileSystem, studioLog);
	if (ownLog !== undefined) {
		lines.push(`  Studio's own log: ${ownLog.path}`);
		pushTail(lines, { label: "  Last lines in Studio's own log:", text: ownLog.text });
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

function updateBootHeadline(version: string | undefined, bootTimeout: number): string {
	return `studio-cli: Studio exited to install ${updateTarget(version)}, and the updated Studio did not start the run within ${bootTimeout.toString()}ms.`;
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
