import { type } from "arktype";
import type buffer from "node:buffer";
import { once } from "node:events";
import process from "node:process";
import type { Except } from "type-fest";
import type { WebSocket, WebSocketServer } from "ws";

import type { FileSystem } from "../../../../file-system/file-system.ts";
import { LuauScriptError } from "../../../../jest-output/luau-script-error.ts";
import {
	nilReturnFrameSchema,
	PLUGIN_KEY_MISMATCH,
	pluginReadyFrameSchema,
	type ResultsFrame,
	resultsFrameSchema,
	startedFrameSchema,
	STUDIO_PROTOCOL_VERSION,
} from "../../../../protocol/backends/studio.ts";
import { type DecodedEnvelope, decodeEnvelope } from "../../../envelope.ts";
import type { BackendResult, BackendTiming, ProjectJob } from "../../../interface.ts";
import { watchStudioInterrupt } from "../../interrupt.ts";
import { readPluginEntries } from "../../plugin/plugin-payload.ts";
import type { ManagedPluginInstall } from "../../plugin/runner-plugin.ts";
import type { StudioCliProcess } from "../cli-types.ts";
import { startProcessWatch } from "../process/process-watch.ts";
import {
	type NilReturnRelay,
	type ResultDeadline,
	type RunDeadlines,
	startNilReturnRelay,
	startRunDeadlines,
} from "./deadlines.ts";

const runFrameSchema = startedFrameSchema
	.or(resultsFrameSchema)
	.or(nilReturnFrameSchema)
	.or(pluginReadyFrameSchema);

type RunFrame = typeof runFrameSchema.infer;

interface RunFrameRoute {
	deadlines: Pick<RunDeadlines, "markStarted" | "markTestsStarted">;
	nilRelay: Except<NilReturnRelay, "clear">;
	onResult: (message: ResultsFrame) => void;
	socket: WebSocket;
}

interface StudioCliResultWait extends ResultDeadline {
	child: StudioCliProcess;
	fileSystem: FileSystem;
	pluginKey: string | undefined;
	reject: (error: Error) => void;
	requestId: string;
	resolve: (message: ResultsFrame) => void;
	server: WebSocketServer;
}

type ResultChannel = Pick<StudioCliResultWait, "child" | "fileSystem" | "server">;

export async function serverPortAsync(server: WebSocketServer): Promise<number> {
	const address = server.address();
	if (address !== null && typeof address === "object") {
		return address.port;
	}

	await once(server, "listening");
	const bound = server.address();
	if (bound === null || typeof bound === "string") {
		throw new Error("studio-cli: result WebSocket server failed to bind a port.");
	}

	return bound.port;
}

export async function waitForResultAsync({
	child,
	deadline,
	fileSystem,
	pluginKey,
	requestId,
	server,
}: ResultChannel & {
	readonly deadline: ResultDeadline;
	readonly pluginKey: string | undefined;
	readonly requestId: string;
}): Promise<ResultsFrame> {
	return new Promise<ResultsFrame>((resolve, reject) => {
		awaitStudioCliResult({
			...deadline,
			child,
			fileSystem,
			pluginKey,
			reject,
			requestId,
			resolve,
			server,
		});
	});
}

export function buildBackendResult(
	message: ResultsFrame,
	{
		jobs,
		plugin,
		timing,
	}: {
		jobs: Array<ProjectJob>;
		plugin: ManagedPluginInstall | undefined;
		timing: BackendTiming;
	},
): BackendResult {
	// Decode first: a bootstrap failure envelope carries no protocolVersion.
	const decoded = decodeRunEnvelope(message.jestOutput, plugin?.describeFolder);
	assertProtocolMatch(message, plugin?.manualPlugins ?? []);

	return {
		...readPluginEntries(decoded, {
			backendName: "studio-cli backend",
			gameOutput: message.gameOutput,
			jobCount: jobs.length,
		}),
		timing,
	};
}

function routeRunFrame(
	message: RunFrame,
	{ deadlines, nilRelay, onResult, socket }: RunFrameRoute,
): void {
	switch (message.type) {
		case "nilReturn": {
			deadlines.markStarted();
			nilRelay.onNilReturn();
			break;
		}
		case "pluginReady": {
			deadlines.markTestsStarted();
			nilRelay.onPluginReady(socket);
			break;
		}
		case "results": {
			onResult(message);
			break;
		}
		case "started": {
			deadlines.markStarted();
			break;
		}
	}
}

function isOtherKeysResult(message: RunFrame, pluginKey: string | undefined): boolean {
	return (
		message.type === "results" &&
		pluginKey !== undefined &&
		message.pluginKey !== undefined &&
		message.pluginKey !== pluginKey
	);
}

function listenForRunFrames({
	pluginKey,
	requestId,
	server,
	...route
}: Except<RunFrameRoute, "socket"> & {
	pluginKey: string | undefined;
	requestId: string;
	server: WebSocketServer;
}): void {
	server.on("connection", (socket) => {
		socket.on("message", (data: buffer.Buffer) => {
			let raw: JSONValue;
			try {
				raw = JSON.parse(data.toString());
			} catch {
				return;
			}

			const message = runFrameSchema(raw);
			if (
				message instanceof type.errors ||
				message.requestId !== requestId ||
				isOtherKeysResult(message, pluginKey)
			) {
				return;
			}

			routeRunFrame(message, { ...route, socket });
		});
	});
}

function startWatches({
	child,
	onExpired,
	requestId,
	...deadlineOptions
}: Except<StudioCliResultWait, "reject" | "resolve" | "server"> & {
	onExpired: (error: Error) => void;
}): Pick<RunFrameRoute, "deadlines" | "nilRelay"> & { settle: () => void } {
	const shared = { ...deadlineOptions, onExpired };
	const deadlines = startRunDeadlines({ ...shared, launch: child });
	const onRelay = deadlines.markTestsStarted;
	const nilRelay = startNilReturnRelay({ ...shared, onRelay, requestId });
	const processWatch = startProcessWatch({
		...shared,
		child,
		onUpdateExit: deadlines.restartBoot,
		warn: (line) => {
			process.stderr.write(line);
		},
	});
	const stopWatchingInterrupt = watchStudioInterrupt((signal) => {
		onExpired(new Error(`studio-cli: Studio run was interrupted (${signal}).`));
	});

	return {
		deadlines,
		nilRelay,
		settle: () => {
			stopWatchingInterrupt();
			processWatch.clear();
			deadlines.clear();
			nilRelay.clear();
		},
	};
}

function awaitStudioCliResult({
	child,
	reject,
	requestId,
	resolve,
	server,
	...deadlineOptions
}: StudioCliResultWait): void {
	const { deadlines, nilRelay, settle } = startWatches({
		...deadlineOptions,
		child,
		onExpired: bail,
		requestId,
	});

	function bail(error: Error): void {
		settle();
		reject(error);
	}

	listenForRunFrames({
		deadlines,
		nilRelay,
		onResult: (result) => {
			settle();
			resolve(result);
		},
		pluginKey: deadlineOptions.pluginKey,
		requestId,
		server,
	});

	server.on("error", bail);
}

function decodeRunEnvelope(
	jestOutput: string,
	describePluginsFolder: ManagedPluginInstall["describeFolder"],
): DecodedEnvelope {
	try {
		return decodeEnvelope(jestOutput);
	} catch (err) {
		if (
			describePluginsFolder !== undefined &&
			err instanceof LuauScriptError &&
			err.message.startsWith(PLUGIN_KEY_MISMATCH)
		) {
			err.message += ` ${describePluginsFolder()}`;
		}

		throw err;
	}
}

function assertProtocolMatch(
	{ pluginVersion, protocolVersion: actual }: ResultsFrame,
	manualPlugins: ReadonlyArray<string>,
): void {
	if (actual === STUDIO_PROTOCOL_VERSION) {
		return;
	}

	const reported = actual === undefined ? "no version" : `v${actual.toString()}`;
	const release = pluginVersion === undefined ? "" : ` from jest-roblox ${pluginVersion}`;
	const remedy =
		manualPlugins.length === 0
			? "Update the jest-roblox Studio plugin to match this CLI version."
			: `Remove or update these copies in the Studio plugins folder: ${manualPlugins.join(", ")}.`;
	throw new Error(
		"studio-cli: jest-roblox Studio plugin protocol version mismatch " +
			`(plugin${release} reported ${reported}, CLI expects v${STUDIO_PROTOCOL_VERSION.toString()}). ${remedy}`,
	);
}
