import * as path from "node:path";

import type { ManagedPluginInstall } from "../backends/runner-plugin.ts";
import {
	studioBootstrapFile,
	studioOutputFile,
	studioRunArgs,
} from "../backends/studio/cli/bootstrap.ts";
import type {
	StudioCliLauncher,
	StudioCliLaunchRequest,
	StudioCliProcess,
} from "../backends/studio/cli/cli-types.ts";
import type { acquireSignInGateAsync } from "../backends/studio/cli/sign-in-gate.ts";
import { findStudioLog } from "../backends/studio/cli/studio-log.ts";
import type { SignInEvent } from "../studio-sign-in/sign-in.ts";
import { SIGN_IN_TIMING, signInStudioAsync } from "../studio-sign-in/sign-in.ts";
import { studioSignInIo } from "../studio-sign-in/studio-io.ts";
import type { ChildProcessRunner } from "../utils/child-process.ts";
import { errorMessage } from "../utils/error-message.ts";
import type { FileSystem } from "../utils/file-system.ts";
import type { LaunchMessage, StudioHostMessage } from "./protocol.ts";

export interface StudioHostDependencies {
	readonly acquireSignInGateAsync: typeof acquireSignInGateAsync;
	readonly childProcess: ChildProcessRunner;
	readonly discoverStudioPath: () => string;
	readonly environment: NodeJS.ProcessEnv;
	readonly fileSystem: FileSystem;
	readonly installPluginAsync: (
		workDirectory: string,
	) => Promise<ManagedPluginInstall | undefined>;
	readonly launch: StudioCliLauncher;
	readonly now: () => number;
	readonly randomId: () => string;
	readonly sleepAsync: (ms: number) => Promise<void>;
	readonly stateDirectory: string;
	readonly studioLogDirectory: string | undefined;
}

export interface HostRun {
	readonly poll: () => Array<StudioHostMessage>;
	readonly process: StudioCliProcess;
	readonly remove: () => void;
}

type PreparedMessage = Extract<StudioHostMessage, { type: "prepared" }>;

const preparing = new WeakMap<StudioHostDependencies, Promise<PreparedMessage>>();

interface HostRunRequest {
	readonly dependencies: StudioHostDependencies;
	readonly request: LaunchMessage;
	readonly runDirectory: string;
}

export async function prepareHostRunAsync(
	dependencies: StudioHostDependencies,
): Promise<PreparedMessage> {
	const current = installAfterAsync(preparing.get(dependencies), dependencies);
	preparing.set(dependencies, current);
	return current;
}

export async function signInOnHostAsync(
	dependencies: StudioHostDependencies,
	{
		onEvent,
		signal,
	}: { readonly onEvent: (event: SignInEvent) => void; readonly signal: AbortSignal },
): Promise<SignInEvent | undefined> {
	const io = studioSignInIo({
		...dependencies,
		logDirectory: dependencies.studioLogDirectory,
		platform: "win32",
		stateDirectory: path.join(dependencies.stateDirectory, "sign-in"),
		studioPath: dependencies.discoverStudioPath(),
	});
	return signInStudioAsync({ io, onEvent, signal, timing: SIGN_IN_TIMING });
}

export function startHostRun(
	dependencies: StudioHostDependencies,
	request: LaunchMessage,
): Error | HostRun {
	const refusal = refuseRunFiles(dependencies.fileSystem, request);
	if (refusal !== undefined) {
		return refusal;
	}

	const runDirectory = path.join(dependencies.stateDirectory, "runs", dependencies.randomId());
	try {
		return launchRun({ dependencies, request, runDirectory });
	} catch (err) {
		dependencies.fileSystem.rmSync(runDirectory, { force: true, recursive: true });
		return new Error(errorMessage(err), { cause: err });
	}
}

async function installPluginAsync(dependencies: StudioHostDependencies): Promise<PreparedMessage> {
	const plugin = await dependencies.installPluginAsync(
		path.join(dependencies.stateDirectory, "plugin"),
	);
	return {
		manualPlugins: [...(plugin?.manualPlugins ?? [])],
		type: "prepared",
		...(plugin === undefined ? {} : { pluginKey: plugin.key }),
	};
}

async function installAfterAsync(
	previous: Promise<PreparedMessage> | undefined,
	dependencies: StudioHostDependencies,
): Promise<PreparedMessage> {
	try {
		await previous;
	} catch {
		// The connection that started `previous` reports its own failure.
	}

	return installPluginAsync(dependencies);
}

function refuseRunFiles(fileSystem: FileSystem, request: LaunchMessage): Error | undefined {
	for (const file of [request.placeFile, request.runScriptFile]) {
		if (
			!path.win32.isAbsolute(file) ||
			!fileSystem.existsSync(file) ||
			fileSystem.statSync(file).isDirectory()
		) {
			return new Error(`studio-host: ${file} is not an absolute path to a file.`);
		}
	}

	return undefined;
}

function launchBase(
	dependencies: StudioHostDependencies,
): Pick<
	StudioCliLaunchRequest,
	"childProcess" | "environment" | "fileSystem" | "platform" | "studioPath"
> {
	return {
		childProcess: dependencies.childProcess,
		environment: dependencies.environment,
		fileSystem: dependencies.fileSystem,
		platform: "win32",
		studioPath: dependencies.discoverStudioPath(),
	};
}

function copyRunFiles(
	fileSystem: FileSystem,
	{ request, runDirectory }: Pick<HostRunRequest, "request" | "runDirectory">,
): { outputFile: string; placeFile: string; runDirectory: string; runScriptFile: string } {
	fileSystem.mkdirSync(runDirectory, { recursive: true });
	const placeFile = path.join(runDirectory, `place${path.win32.extname(request.placeFile)}`);
	const runScriptFile = studioBootstrapFile(runDirectory);
	fileSystem.copyFileSync(request.placeFile, placeFile);
	fileSystem.copyFileSync(request.runScriptFile, runScriptFile);
	return { outputFile: studioOutputFile(runDirectory), placeFile, runDirectory, runScriptFile };
}

function readText(fileSystem: FileSystem, file: string): string | undefined {
	try {
		return fileSystem.readFileSync(file, "utf-8");
	} catch {
		return undefined;
	}
}

function relayFiles({
	clientRunScriptFile,
	dependencies: { fileSystem, studioLogDirectory },
	launchedAtMs,
	outputFile,
	runScriptFile,
}: {
	readonly clientRunScriptFile: string;
	readonly dependencies: StudioHostDependencies;
	readonly launchedAtMs: number;
	readonly outputFile: string;
	readonly runScriptFile: string;
}): () => Array<StudioHostMessage> {
	const read = new Set<string>();
	let logPath: string | undefined;
	let sentOutput = "";
	let sentLog: string | undefined;
	return () => {
		const messages: Array<StudioHostMessage> = [];
		const output = readText(fileSystem, outputFile) ?? "";
		if (output !== sentOutput) {
			sentOutput = output;
			messages.push({ data: output, type: "output" });
		}

		logPath ??= findStudioLog(fileSystem, {
			directory: studioLogDirectory,
			launchedAtMs,
			read,
			runScriptFile,
		})?.path;
		const log = logPath === undefined ? undefined : readText(fileSystem, logPath);
		if (logPath !== undefined && log !== undefined && log !== sentLog) {
			sentLog = log;
			messages.push({
				name: path.win32.basename(logPath),
				text: log.split(runScriptFile).join(clientRunScriptFile),
				type: "log",
			});
		}

		return messages;
	};
}

function launchRun({ dependencies, request, runDirectory }: HostRunRequest): HostRun {
	const base = launchBase(dependencies);
	const files = copyRunFiles(dependencies.fileSystem, { request, runDirectory });
	const poll = relayFiles({
		...files,
		clientRunScriptFile: request.runScriptFile,
		dependencies,
		launchedAtMs: dependencies.now(),
	});
	const studio = dependencies.launch({
		...base,
		...files,
		args: studioRunArgs(files),
		headed: request.headed,
		hiddenDesktop: request.hidden && !request.headed,
	});

	return {
		poll,
		process: studio,
		remove: () => {
			dependencies.fileSystem.rmSync(runDirectory, { force: true, recursive: true });
		},
	};
}
