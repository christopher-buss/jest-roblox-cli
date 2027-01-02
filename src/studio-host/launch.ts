import { Buffer } from "node:buffer";
import * as path from "node:path";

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
import { findStudioLog } from "../backends/studio/cli/watch/studio-log.ts";
import type { ManagedPluginInstall } from "../backends/studio/plugin/runner-plugin.ts";
import { errorMessage } from "../errors/error-message.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import type { SignInEvent } from "../studio-sign-in/sign-in.ts";
import { SIGN_IN_TIMING, signInStudioAsync } from "../studio-sign-in/sign-in.ts";
import { studioSignInIo } from "../studio-sign-in/studio-io.ts";
import type { LaunchMessage, StudioHostMessage } from "./messages.ts";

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
	readonly writeLine: (line: string) => void;
}

export interface HostRun {
	readonly poll: () => Array<StudioHostMessage>;
	readonly process: StudioCliProcess;
	readonly remove: () => void;
}

const REMOVE_ATTEMPTS = 30;
const REMOVE_WAIT_MS = 1000;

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
		acquireSignInGateAsync: async (gate) => {
			return dependencies.acquireSignInGateAsync({
				...gate,
				writeLine: dependencies.writeLine,
			});
		},
		launch: hostLauncher(dependencies),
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
	const runDirectory = path.join(dependencies.stateDirectory, "runs", dependencies.randomId());
	try {
		return launchRun({ dependencies, request, runDirectory });
	} catch (err) {
		void removeRunDirectoryAsync(dependencies, runDirectory);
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

function hostLauncher({ launch, writeLine }: StudioHostDependencies): StudioCliLauncher {
	return (request) => launch({ ...request, writeLine });
}

async function removeRunDirectoryAsync(
	{ fileSystem, sleepAsync, writeLine }: StudioHostDependencies,
	runDirectory: string,
): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			fileSystem.rmSync(runDirectory, { force: true, recursive: true });
			return;
		} catch (err) {
			if (attempt === REMOVE_ATTEMPTS) {
				writeLine(`studio-host: left ${runDirectory} on the disk: ${errorMessage(err)}`);
				return;
			}
		}

		await sleepAsync(REMOVE_WAIT_MS);
	}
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

function writeRunFiles(
	fileSystem: FileSystem,
	{ request, runDirectory }: Pick<HostRunRequest, "request" | "runDirectory">,
): { outputFile: string; placeFile: string; runDirectory: string; runScriptFile: string } {
	fileSystem.mkdirSync(runDirectory, { recursive: true });
	const placeFile = path.join(runDirectory, `place${request.placeExtension}`);
	const runScriptFile = studioBootstrapFile(runDirectory);
	fileSystem.writeFileSync(placeFile, Buffer.from(request.place, "base64"));
	fileSystem.writeFileSync(runScriptFile, request.runScript);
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

function relayLaunchStep(studio: StudioCliProcess): () => Array<StudioHostMessage> {
	let sent: string | undefined;
	return () => {
		const step = studio.launchStep?.();
		if (step === undefined || step === sent) {
			return [];
		}

		sent = step;
		return [{ step, type: "started" }];
	};
}

function trackPollGap(
	now: () => number,
	launchedAtMs: number,
): { readonly longestMs: () => number; readonly polled: () => void } {
	let lastPollMs = launchedAtMs;
	let longestMs = 0;
	return {
		longestMs: () => longestMs,
		polled: () => {
			const polledAtMs = now();
			longestMs = Math.max(longestMs, polledAtMs - lastPollMs);
			lastPollMs = polledAtMs;
		},
	};
}

function logSearchReport(
	{ now, writeLine }: StudioHostDependencies,
	{ launchedAtMs, studio }: { readonly launchedAtMs: number; readonly studio: StudioCliProcess },
): {
	readonly polled: (messages: Array<StudioHostMessage>) => Array<StudioHostMessage>;
	readonly removed: () => void;
} {
	const gap = trackPollGap(now, launchedAtMs);
	let isWritten = false;
	function write(result: string): void {
		if (isWritten) {
			return;
		}

		isWritten = true;
		const step = studio.launchStep?.();
		const suffix = step === undefined ? "" : ` (${step})`;
		writeLine(
			`studio-host: ${result}${suffix}; the longest time between two polls was ${gap.longestMs()}ms.`,
		);
	}

	return {
		polled: (messages) => {
			gap.polled();
			const log = messages.find((message) => message.type === "log");
			if (log !== undefined) {
				write(`found ${log.name}`);
			}

			return messages;
		},
		removed: () => {
			write("found no Studio log");
		},
	};
}

function launchRun({ dependencies, request, runDirectory }: HostRunRequest): HostRun {
	const base = launchBase(dependencies);
	const files = writeRunFiles(dependencies.fileSystem, { request, runDirectory });
	const launchedAtMs = dependencies.now();
	const poll = relayFiles({
		...files,
		clientRunScriptFile: request.runScriptLabel,
		dependencies,
		launchedAtMs,
	});
	const studio = hostLauncher(dependencies)({
		...base,
		...files,
		args: studioRunArgs(files),
		headed: request.headed,
		hiddenDesktop: request.hidden && !request.headed,
	});
	const pollLaunchStep = relayLaunchStep(studio);
	const report = logSearchReport(dependencies, { launchedAtMs, studio });

	return {
		poll: () => report.polled([...pollLaunchStep(), ...poll()]),
		process: studio,
		remove: () => {
			report.removed();
			void removeRunDirectoryAsync(dependencies, runDirectory);
		},
	};
}
