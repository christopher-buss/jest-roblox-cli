import type { Except } from "type-fest";
import type { WebSocket } from "ws";

import type { FileSystem } from "../../../../file-system/file-system.ts";
import {
	encodeNilRelayFrame,
	NIL_RETURN_PLUGIN_WAIT_MS,
} from "../../../../protocol/backends/studio.ts";
import { isGameOutputFlushMarker } from "../../../../protocol/game-output.ts";
import { BOOT_TIMEOUT_ENV } from "../../boot-timeout.ts";
import type { StudioCliProcess } from "../cli-types.ts";
import { type ArmExpiry, type Boot, bootCapMs, type Headline, startBoot } from "./boot-watch.ts";
import { findStudioLog, type StudioLogSearch } from "./studio-log.ts";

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

export interface RunDeadlines {
	clear: () => void;
	markStarted: () => void;
	markTestsStarted: () => void;
	restartBoot: (version: string | undefined) => void;
}

export interface NilReturnRelay {
	clear: () => void;
	onNilReturn: () => void;
	onPluginReady: (socket: WebSocket) => void;
}

export type UnansweredLogs = Pick<ResultDeadline, "outputFile" | "studioLog">;

interface RunPhases {
	armSetup: () => NodeJS.Timeout;
	armTests: () => NodeJS.Timeout;
	boot: Boot;
}

interface NilReturnRelayOptions extends UnansweredLogs {
	fileSystem: FileSystem;
	onExpired: (error: Error) => void;
	onRelay: () => void;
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
}): ArmExpiry {
	return (ms, headline) => {
		return setTimeout(() => {
			onExpired(unansweredError({ ...logs, fileSystem, headline }));
		}, ms);
	};
}

export function startRunDeadlines({
	bootTimeout,
	fileSystem,
	launch,
	onExpired,
	onStarted,
	timeout,
	...logs
}: ResultDeadline & {
	fileSystem: FileSystem;
	launch: Pick<StudioCliProcess, "launchStep" | "updateStep">;
	onExpired: (error: Error) => void;
}): RunDeadlines {
	const arm = expiryTimer({ ...logs, fileSystem, onExpired });
	const setupLimit = bootCapMs(bootTimeout) + timeout;
	return trackPhases({
		armSetup: () => {
			onStarted();
			return arm(setupLimit, setupHeadline(setupLimit));
		},
		armTests: () => {
			return arm(timeout, `studio-cli: Studio run timed out after ${timeout.toString()}ms.`);
		},
		boot: startBoot({ ...launch, arm, bootTimeout, fileSystem, search: logs.studioLog }),
	});
}

export function startNilReturnRelay({
	onExpired,
	onRelay,
	requestId,
	...unanswered
}: NilReturnRelayOptions): NilReturnRelay {
	// Remove the nil relay once Roblox fixes
	// https://devforum.roblox.com/t/executerunmodeasync-returns-nil-when-called-from-task-runscript-before-the-place-reaches-placeidle/4921336
	const pluginSockets = new Set<WebSocket>();
	let timer: NodeJS.Timeout | undefined;

	function clear(): void {
		clearTimeout(timer);
	}

	function relayTo(socket: WebSocket): void {
		socket.send(encodeNilRelayFrame(requestId));
		clear();
		onRelay();
	}

	function onNilReturn(): void {
		if (timer !== undefined) {
			return;
		}

		timer = setTimeout(() => {
			onExpired(nilReturnError(unanswered));
		}, NIL_RETURN_PLUGIN_WAIT_MS);
		for (const socket of pluginSockets) {
			relayTo(socket);
		}
	}

	function onPluginReady(socket: WebSocket): void {
		pluginSockets.add(socket);
		if (timer !== undefined) {
			relayTo(socket);
		}
	}

	return { clear, onNilReturn, onPluginReady };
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
	headline: Headline;
}): Error {
	const ownLog = findStudioLog(
		fileSystem,
		typeof headline === "string" ? studioLog : headline.studioLog,
	);
	const lines = [
		typeof headline === "string" ? headline : headline.describe(ownLog),
		`  Studio log: ${outputFile}`,
	];
	pushTail(lines, {
		label: "  Last lines Studio logged:",
		text: readOutputLog(fileSystem, outputFile),
	});
	if (ownLog !== undefined) {
		lines.push(`  Studio's own log: ${ownLog.path}`);
		pushTail(lines, { label: "  Last lines in Studio's own log:", text: ownLog.text });
	}

	return new Error(lines.join("\n"));
}

function trackPhases({ armSetup, armTests, boot }: RunPhases): RunDeadlines {
	let phase: "boot" | "ended" | "setup" | "tests" = "boot";
	let timer: NodeJS.Timeout | undefined;
	function clear(): void {
		boot.clear();
		clearTimeout(timer);
		phase = "ended";
	}

	function markStarted(): void {
		if (phase !== "boot") {
			return;
		}

		clear();
		phase = "setup";
		timer = armSetup();
	}

	function markTestsStarted(): void {
		markStarted();
		if (phase === "ended") {
			return;
		}

		clear();
		phase = "tests";
		timer = armTests();
	}

	return { clear, markStarted, markTestsStarted, restartBoot: boot.restart };
}

function setupHeadline(setupLimit: number): string {
	return [
		`studio-cli: Studio setup timed out: the play server did not report that it was ready for tests, and sent no result, within ${setupLimit.toString()}ms of the start of the run.`,
		`  On a slow machine, set ${BOOT_TIMEOUT_ENV} to allow a slower setup.`,
	].join("\n");
}

function nilReturnError({
	pluginKey,
	...unanswered
}: Except<NilReturnRelayOptions, "onExpired" | "onRelay" | "requestId">): Error {
	const headline =
		pluginKey === undefined
			? NIL_RETURN_HEADLINE
			: `${NIL_RETURN_HEADLINE}\n  No copy of the Studio plugin ${pluginKey} answered: it did not load, Studio refused it a socket, or the play server never started running.`;
	return unansweredError({ ...unanswered, headline });
}
