import { createConnection } from "node:net";
import * as path from "node:path";
import type { Duplex } from "node:stream";
import type { Except } from "type-fest";

import type { StudioHostMode } from "../../../../config/config-types.ts";
import type { FileSystem } from "../../../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../../../process/child-process.ts";
import type { StudioHostMessage } from "../../../../studio-host/messages.ts";
import { PLACE_EXTENSIONS, STUDIO_HOST_PROTOCOL } from "../../../../studio-host/messages.ts";
import type { ClientSideChannel } from "../../../../studio-host/protocol.ts";
import {
	clientChannel,
	defaultStudioHostTokenFile,
	STUDIO_HOST_MODES,
	STUDIO_HOST_PIPE_ENV,
	STUDIO_HOST_TOKEN_FILE_ENV,
	studioHostPipePath,
} from "../../../../studio-host/protocol.ts";
import { VERSION } from "../../../../version.ts";
import type { ManagedPluginInstall } from "../../plugin/runner-plugin.ts";
import type { StudioCliProcess, StudioRunLauncher } from "../cli-types.ts";
import { HostReplies } from "./host-replies.ts";
import { dropWhenSilent, type RemoteStudioOptions, remoteStudioProcess } from "./remote-studio.ts";

const STUDIO_HOST_MODE_ENV = "JEST_ROBLOX_STUDIO_HOST";
const DESKTOP_SESSION_ENV = "SESSIONNAME";
const LOG_DIRECTORY = "studio-host-logs";
const SESSION_QUERY_TIMEOUT_MS = 30_000;
const SESSION_ID_PATTERN = /^\d+$/u;
const HOST_OFF_HINT =
	"To run without the host, pass --studioHost off to a test run, or set " +
	`${STUDIO_HOST_MODE_ENV}=off for studio-sign-in.`;

export interface StudioHostRun {
	readonly close: () => void;
	readonly installPluginAsync: () => Promise<ManagedPluginInstall | undefined>;
	readonly launch: StudioRunLauncher;
}

export interface StudioHostConnectOptions {
	readonly childProcess: ChildProcessRunner;
	readonly closeTimeoutMs: number;
	readonly connect: (pipe: string) => Promise<Duplex | NodeJS.ErrnoException>;
	readonly environment: NodeJS.ProcessEnv;
	readonly fileSystem: FileSystem;
	readonly logDirectory: string;
	readonly mode: StudioHostMode | undefined;
	readonly platform: NodeJS.Platform;
	readonly replyTimeoutMs: number;
	readonly version: string;
}

export type StudioHostSelectOptions = Pick<
	StudioHostConnectOptions,
	"childProcess" | "connect" | "environment" | "fileSystem" | "mode" | "platform"
>;

export interface StudioHostSocket {
	readonly socket: Duplex;
	readonly token: string;
}

export type StudioHostConnector = (workDirectory: string) => Promise<StudioHostRun | undefined>;

export async function greetStudioHostAsync(
	{ channel, replies }: { readonly channel: ClientSideChannel; readonly replies: HostReplies },
	{
		replyTimeoutMs,
		token,
		version,
	}: Pick<StudioHostConnectOptions, "replyTimeoutMs" | "version"> & { readonly token: string },
): Promise<void> {
	channel.send({ protocol: STUDIO_HOST_PROTOCOL, token, type: "hello", version });
	const ready = await replies.nextAsync(replyTimeoutMs);
	if (ready.type !== "ready") {
		throw unexpected(ready, "ready");
	}
}

export async function openStudioHostSocketAsync(
	options: StudioHostSelectOptions,
): Promise<StudioHostSocket | undefined> {
	if (
		resolveMode(options) === "off" ||
		options.platform !== "win32" ||
		!(await isSessionZeroAsync(options))
	) {
		return undefined;
	}

	const pipe = studioHostPipePath(options.environment[STUDIO_HOST_PIPE_ENV]);
	const socket = await options.connect(pipe);
	if (socket instanceof Error) {
		if (socket.code === "ENOENT") {
			throw new Error(
				`jest-roblox runs in Windows session 0, where Studio cannot start, and no studio-host listens on ${pipe}. ` +
					`Start \`jest-roblox studio-host\` in the desktop user's session. ${HOST_OFF_HINT}`,
				{ cause: socket },
			);
		}

		throw new Error(`studio-host pipe ${pipe} refused the connection: ${socket.message}`, {
			cause: socket,
		});
	}

	try {
		return { socket, token: readToken(options) };
	} catch (err) {
		socket.destroy();
		throw err;
	}
}

// Stryker disable all: unit specs pass their own connection
/* v8 ignore start -- pipe adapter. */
export async function connectToPipeAsync(pipe: string): Promise<Duplex | NodeJS.ErrnoException> {
	return new Promise((resolve) => {
		const socket = createConnection(pipe);
		socket.once("error", resolve);
		socket.once("connect", () => {
			socket.off("error", resolve);
			resolve(socket);
		});
	});
}
/* v8 ignore stop -- end of the adapter. */
// Stryker restore all

export function studioHostConnector(
	options: Except<StudioHostConnectOptions, "connect" | "logDirectory" | "version"> &
		Partial<Pick<StudioHostConnectOptions, "connect" | "version">>,
): StudioHostConnector {
	return async (workDirectory) => {
		return connectStudioHostAsync({
			...options,
			connect: options.connect ?? connectToPipeAsync,
			logDirectory: path.join(workDirectory, LOG_DIRECTORY),
			version: options.version ?? VERSION,
		});
	};
}

function unexpected(message: StudioHostMessage, expected: string): Error {
	return new Error(`studio-host sent ${message.type} where ${expected} was expected.`);
}

function readToken({
	environment,
	fileSystem,
}: Pick<StudioHostSelectOptions, "environment" | "fileSystem">): string {
	const tokenFile =
		environment[STUDIO_HOST_TOKEN_FILE_ENV] ?? defaultStudioHostTokenFile(environment);
	try {
		return fileSystem.readFileSync(tokenFile, "utf-8").trim();
	} catch (err) {
		throw new Error(
			`studio-host is running, but this run cannot read its token file ${tokenFile}. Let the CI account read it. ${HOST_OFF_HINT}`,
			{ cause: err },
		);
	}
}

function resolveMode({ environment, mode }: StudioHostSelectOptions): StudioHostMode {
	const fromEnvironment = environment[STUDIO_HOST_MODE_ENV];
	if (mode !== undefined || fromEnvironment === undefined || fromEnvironment === "") {
		return mode ?? "auto";
	}

	const fromName = STUDIO_HOST_MODES.find((candidate) => candidate === fromEnvironment);
	if (fromName === undefined) {
		throw new Error(`${STUDIO_HOST_MODE_ENV} must be one of: ${STUDIO_HOST_MODES.join(", ")}`);
	}

	return fromName;
}

function sessionQueryError(reason: string, cause?: Error): Error {
	return new Error(
		`Cannot read the Windows session id to select studio-host: ${reason}. ${HOST_OFF_HINT}`,
		{ cause },
	);
}

async function querySessionIdAsync(childProcess: ChildProcessRunner): Promise<string> {
	return new Promise((resolve, reject) => {
		childProcess.execFile(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				"[Diagnostics.Process]::GetCurrentProcess().SessionId",
			],
			{ encoding: "utf8", timeout: SESSION_QUERY_TIMEOUT_MS, windowsHide: true },
			(err, stdout) => {
				if (err === null) {
					resolve(stdout.trim());
					return;
				}

				const reason =
					err.killed === true
						? `PowerShell did not finish in ${(SESSION_QUERY_TIMEOUT_MS / 1000).toString()} seconds`
						: err.message.trim();
				reject(sessionQueryError(reason, err));
			},
		);
	});
}

async function isSessionZeroAsync({
	childProcess,
	environment,
}: Pick<StudioHostSelectOptions, "childProcess" | "environment">): Promise<boolean> {
	if ((environment[DESKTOP_SESSION_ENV] ?? "") !== "") {
		return false;
	}

	const sessionId = await querySessionIdAsync(childProcess);
	if (!SESSION_ID_PATTERN.test(sessionId)) {
		throw sessionQueryError(
			`PowerShell printed ${JSON.stringify(sessionId)}, not a whole number`,
		);
	}

	return sessionId === "0";
}

async function prepareAsync(
	host: { readonly channel: ClientSideChannel; readonly replies: HostReplies },
	options: Pick<StudioHostConnectOptions, "replyTimeoutMs" | "version"> & {
		readonly token: string;
	},
): Promise<ManagedPluginInstall | undefined> {
	const { channel, replies } = host;
	await greetStudioHostAsync(host, options);
	channel.send({ type: "prepare" });
	const prepared = await replies.nextAsync(options.replyTimeoutMs);
	replies.stop();
	if (prepared.type !== "prepared") {
		throw unexpected(prepared, "prepared");
	}

	return prepared.pluginKey === undefined
		? undefined
		: { key: prepared.pluginKey, manualPlugins: prepared.manualPlugins };
}

function launchOnHost(
	request: Parameters<StudioRunLauncher>[0],
	host: Except<RemoteStudioOptions, "outputFile">,
): StudioCliProcess {
	const placeExtension = PLACE_EXTENSIONS.find(
		(extension) => extension === path.extname(request.placeFile).toLowerCase(),
	);
	if (placeExtension === undefined) {
		throw new Error(
			`studio-host can only run a ${PLACE_EXTENSIONS.join(" or ")} place, not ${request.placeFile}.`,
		);
	}

	const { fileSystem } = host;
	fileSystem.mkdirSync(host.logDirectory, { recursive: true });
	host.channel.send({
		headed: request.headed,
		hidden: request.hiddenDesktop,
		place: fileSystem.readFileSync(request.placeFile).toString("base64"),
		placeExtension,
		runScript: fileSystem.readFileSync(request.runScriptFile, "utf-8"),
		runScriptLabel: request.runScriptFile,
		type: "launch",
	});
	return remoteStudioProcess({ ...host, outputFile: request.outputFile });
}

function openStudioHostRun({
	closeTimeoutMs,
	fileSystem,
	logDirectory,
	replyTimeoutMs,
	socket,
	token,
	version,
}: Pick<
	StudioHostConnectOptions,
	"closeTimeoutMs" | "fileSystem" | "logDirectory" | "replyTimeoutMs" | "version"
> & {
	readonly socket: Duplex;
	readonly token: string;
}): StudioHostRun {
	const channel = clientChannel(socket);
	const replies = new HostReplies(channel);
	let hasLaunched = false;
	return {
		close: () => {
			if (hasLaunched) {
				return;
			}

			channel.close();
			dropWhenSilent(channel, closeTimeoutMs);
		},
		installPluginAsync: async () => {
			return prepareAsync({ channel, replies }, { replyTimeoutMs, token, version });
		},
		launch: (request) => {
			hasLaunched = true;
			return launchOnHost(request, { channel, closeTimeoutMs, fileSystem, logDirectory });
		},
	};
}

async function connectStudioHostAsync(
	options: StudioHostConnectOptions,
): Promise<StudioHostRun | undefined> {
	const host = await openStudioHostSocketAsync(options);
	return host === undefined ? undefined : openStudioHostRun({ ...options, ...host });
}
