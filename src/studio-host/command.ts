import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import process from "node:process";
import type { Duplex } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

import { launchStudioProcess } from "../backends/studio/cli/process/process.ts";
import { acquireSignInGateAsync } from "../backends/studio/cli/sign-in-gate.ts";
import { studioLogDirectory } from "../backends/studio/cli/watch/studio-log.ts";
import { discoverEnvironmentStudioPath } from "../backends/studio/discovery.ts";
import { installRunnerPluginAsync } from "../backends/studio/plugin/runner-plugin.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { nodeFileSystem } from "../file-system/file-system.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import { nodeChildProcessRunner } from "../process/child-process.ts";
import { VERSION } from "../version.ts";
import type { StudioHostDependencies } from "./launch.ts";
import {
	defaultStudioHostTokenFile,
	STUDIO_HOST_PIPE_ENV,
	STUDIO_HOST_TOKEN_FILE_ENV,
	studioHostPipePath,
} from "./protocol.ts";
import { serveStudioHostConnection, type StudioHostConnectionOptions } from "./server.ts";

export const STUDIO_HOST_COMMAND = "studio-host";

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[\da-f]{64}$/u;
const MAX_CONNECTIONS = 8;
const OPEN_WORK_SECONDS = 15;

/** What the `studio-host` command reaches the machine through. */
export interface StudioHostCommandDependencies {
	/** Lets one Studio launch sign in at a time. */
	readonly acquireSignInGateAsync: typeof acquireSignInGateAsync;
	/** Starts Studio and the helper processes. */
	readonly childProcess: ChildProcessRunner;
	/** Names the pipe, the token file and Studio's folders. */
	readonly environment: NodeJS.ProcessEnv;
	/** Holds the token, the run copies and the plugin. */
	readonly fileSystem: FileSystem;
	/** Starts listening on a pipe; resolves once the pipe closes. */
	readonly listen: (pipe: string, onConnection: (socket: Duplex) => void) => Promise<void>;
	/** The host's platform; the command runs on Windows only. */
	readonly platform: NodeJS.Platform;
	/** Waits between two reads of Studio's logs. */
	readonly sleepAsync: (ms: number) => Promise<void>;
	/** The folder that holds each run's copies. */
	readonly stateDirectory: string;
	/** Prints one status line. */
	readonly writeLine: (line: string) => void;
}

export async function runStudioHostCommandAsync(
	args: Array<string>,
	dependencies: StudioHostCommandDependencies,
): Promise<number> {
	if (dependencies.platform !== "win32") {
		dependencies.writeLine("studio-host is Windows only.");
		return 1;
	}

	const { values } = parseArgs({
		args,
		options: { "pipe": { type: "string" }, "token-file": { type: "string" } },
		strict: true,
	});
	const { environment, fileSystem } = dependencies;
	const pipe = studioHostPipePath(values.pipe ?? environment[STUDIO_HOST_PIPE_ENV]);
	const tokenFile =
		values["token-file"] ??
		environment[STUDIO_HOST_TOKEN_FILE_ENV] ??
		defaultStudioHostTokenFile(environment);
	const token = readOrCreateToken(fileSystem, tokenFile);
	dependencies.writeLine(`studio-host ${VERSION} listening on ${pipe}`);
	await serveConnectionsAsync(
		{ ...dependencies, pipe },
		{ dependencies: hostDependencies(dependencies), token, version: VERSION },
	);
	return 0;
}

function limitConnections(serve: (socket: Duplex) => void): (socket: Duplex) => void {
	let open = 0;
	return (socket) => {
		if (open >= MAX_CONNECTIONS) {
			socket.destroy();
			return;
		}

		open++;
		socket.once("close", () => {
			open--;
		});
		serve(socket);
	};
}

async function settleOpenWorkAsync(
	openWork: ReadonlySet<Promise<void>>,
	writeLine: (line: string) => void,
): Promise<void> {
	const limit = Promise.withResolvers<void>();
	const timer = setTimeout(() => {
		writeLine(
			`studio-host: ended while ${openWork.size} Studio had not stopped after ${OPEN_WORK_SECONDS} seconds.`,
		);
		limit.resolve();
	}, OPEN_WORK_SECONDS * 1000);
	await Promise.race([Promise.all(openWork), limit.promise]);
	clearTimeout(timer);
}

async function serveConnectionsAsync(
	{
		listen,
		pipe,
		writeLine,
	}: Pick<StudioHostCommandDependencies, "listen" | "writeLine"> & { pipe: string },
	options: Pick<StudioHostConnectionOptions, "dependencies" | "token" | "version">,
): Promise<void> {
	const openWork = new Set<Promise<void>>();
	await listen(
		pipe,
		limitConnections((socket) => {
			serveStudioHostConnection(socket, { ...options, openWork });
		}),
	);
	await settleOpenWorkAsync(openWork, writeLine);
}

function readOrCreateToken(fileSystem: FileSystem, tokenFile: string): string {
	if (fileSystem.existsSync(tokenFile)) {
		const token = fileSystem.readFileSync(tokenFile, "utf-8").trim();
		if (!TOKEN_PATTERN.test(token)) {
			throw new Error(
				`studio-host: ${tokenFile} holds no valid token. Delete it to make a new one.`,
			);
		}

		return token;
	}

	const token = randomBytes(TOKEN_BYTES).toHex();
	fileSystem.mkdirSync(path.win32.dirname(tokenFile), { recursive: true });
	fileSystem.writeFileSync(tokenFile, `${token}\n`, { flag: "wx" });
	return token;
}

// Stryker disable all: the unit spec passes a fake listener
/* v8 ignore start -- pipe and machine adapters. */
function hostDependencies({
	acquireSignInGateAsync: acquireGateAsync,
	childProcess,
	environment,
	fileSystem,
	sleepAsync,
	stateDirectory,
	writeLine,
}: StudioHostCommandDependencies): StudioHostDependencies {
	return {
		acquireSignInGateAsync: acquireGateAsync,
		childProcess,
		discoverStudioPath: () => {
			return discoverEnvironmentStudioPath({ environment, fileSystem, platform: "win32" });
		},
		environment,
		fileSystem,
		installPluginAsync: async (workDirectory) => {
			return installRunnerPluginAsync({
				childProcess,
				environment,
				fileSystem,
				platform: "win32",
				workDirectory,
			});
		},
		launch: launchStudioProcess,
		now: Date.now,
		randomId: randomUUID,
		sleepAsync,
		stateDirectory,
		studioLogDirectory: studioLogDirectory({ environment, platform: "win32" }),
		writeLine,
	};
}

async function listenOnPipeAsync(
	pipe: string,
	onConnection: (socket: Duplex) => void,
): Promise<void> {
	const server = createServer(onConnection);
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen({ path: pipe, readableAll: true, writableAll: true }, () => {
			server.off("error", reject);
			resolve();
		});
	});
	await new Promise<void>((resolve) => {
		server.once("close", resolve);
	});
}

export const NODE_STUDIO_HOST_DEPENDENCIES: StudioHostCommandDependencies = {
	acquireSignInGateAsync,
	childProcess: nodeChildProcessRunner,
	environment: process.env,
	fileSystem: nodeFileSystem,
	listen: listenOnPipeAsync,
	platform: process.platform,
	sleepAsync: delay,
	stateDirectory: path.join(os.tmpdir(), "jest-roblox-studio-host"),
	writeLine: (line) => {
		process.stderr.write(`${line}\n`);
	},
};

/** The pipe server of a Studio Host that another process runs. */
export interface StudioHostServer {
	/**
	 * Starts listening on the pipe and hands each connection to the host. Let
	 * every account open the pipe: the token guards it. The host serves until
	 * this promise resolves.
	 */
	readonly listen: (pipe: string, onConnection: (socket: Duplex) => void) => Promise<void>;
	/** Prints one status line. */
	readonly writeLine: (line: string) => void;
}

/**
 * Run the `studio-host` command on this machine with your own pipe server, so
 * your process decides when the host stops.
 *
 * @param args - The arguments after `studio-host`.
 * @param server - The pipe server and the status output.
 * @returns The exit code once `server.listen` resolves.
 */
export async function runStudioHostAsync(
	args: Array<string>,
	server: StudioHostServer,
): Promise<number> {
	return runStudioHostCommandAsync(args, { ...NODE_STUDIO_HOST_DEPENDENCIES, ...server });
}
/* v8 ignore stop -- end of the adapter. */
// Stryker restore all
