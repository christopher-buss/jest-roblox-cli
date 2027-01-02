import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import type { Duplex } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

import type { StudioCliLauncher } from "../backends/studio/cli/cli-types.ts";
import { launchEnvironment } from "../backends/studio/cli/cli.ts";
import {
	connectToPipeAsync,
	greetStudioHostAsync,
	openStudioHostSocketAsync,
	type StudioHostSocket,
} from "../backends/studio/cli/host/host-launcher.ts";
import { HostReplies } from "../backends/studio/cli/host/host-replies.ts";
import { launchStudioProcess } from "../backends/studio/cli/process/process.ts";
import { acquireSignInGateAsync } from "../backends/studio/cli/sign-in-gate.ts";
import { studioLogDirectory } from "../backends/studio/cli/watch/studio-log.ts";
import { discoverEnvironmentStudioPath } from "../backends/studio/discovery.ts";
import { watchStudioInterrupt } from "../backends/studio/interrupt.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { nodeFileSystem } from "../file-system/file-system.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import { nodeChildProcessRunner } from "../process/child-process.ts";
import type { StudioHostMessage } from "../studio-host/messages.ts";
import {
	clientChannel,
	isSignInEvent,
	STUDIO_HOST_PIPE_ENV,
	STUDIO_HOST_TOKEN_FILE_ENV,
} from "../studio-host/protocol.ts";
import { VERSION } from "../version.ts";
import { SIGN_IN_TIMING, type SignInEvent, signInStudioAsync } from "./sign-in.ts";
import { studioSignInIo } from "./studio-io.ts";

export const STUDIO_SIGN_IN_COMMAND = "studio-sign-in";

const TIMEOUT_PATTERN = /^[1-9]\d*$/u;
const TIMED_OUT = { type: "timed-out" } satisfies SignInEvent;

/** What the `studio-sign-in` command reaches the machine through. */
export interface SignInCommandDependencies {
	/** Waits until no other Studio launch is signing in. */
	readonly acquireSignInGateAsync: typeof acquireSignInGateAsync;
	/** Starts Studio and asks Windows for the session. */
	readonly childProcess: ChildProcessRunner;
	/** Opens the Studio Host's pipe. */
	readonly connect: (pipe: string) => Promise<Duplex | NodeJS.ErrnoException>;
	/** Names the pipe, the token file and Studio's folders. */
	readonly environment: NodeJS.ProcessEnv;
	/** Reads the token and Studio's logs. */
	readonly fileSystem: FileSystem;
	/** Starts Studio on this machine. */
	readonly launch: StudioCliLauncher;
	/** The clock that bounds each wait. */
	readonly now: () => number;
	/** The platform Studio starts on. */
	readonly platform: NodeJS.Platform;
	/** Waits between two reads of Studio's logs. */
	readonly sleepAsync: (ms: number) => Promise<void>;
	/** The folder for Studio's lock file. */
	readonly stateDirectory: string;
	/** Calls back on Ctrl+C until the returned function stops it. */
	readonly watchInterrupt: (onInterrupt: () => void) => () => void;
	/** Prints one status line. */
	readonly writeLine: (line: string) => void;
}

export async function runStudioSignInCommandAsync(
	args: Array<string>,
	dependencies: SignInCommandDependencies,
): Promise<number> {
	const { values } = parseArgs({
		args,
		options: {
			"pipe": { type: "string" },
			"timeout": { type: "string" },
			"token-file": { type: "string" },
		},
		strict: true,
	});
	const timeoutMs = parseTimeout(values.timeout);
	const machine = {
		...dependencies,
		environment: {
			...dependencies.environment,
			...(values.pipe === undefined ? {} : { [STUDIO_HOST_PIPE_ENV]: values.pipe }),
			...(values["token-file"] === undefined
				? {}
				: { [STUDIO_HOST_TOKEN_FILE_ENV]: values["token-file"] }),
		},
	};
	const report = reporter(dependencies.writeLine);
	const host = await openStudioHostSocketAsync({ ...machine, mode: undefined });
	const outcome =
		host === undefined
			? await signInHereAsync(machine, { report, timeoutMs })
			: await signInThroughHostAsync(host, { machine, report, timeoutMs });
	return outcome?.type === "signed-in" ? 0 : 1;
}

function parseTimeout(value: string | undefined): number {
	if (value === undefined) {
		return SIGN_IN_TIMING.capMs;
	}

	if (!TIMEOUT_PATTERN.test(value)) {
		throw new Error(`studio-sign-in: --timeout must be a whole number of ms, not ${value}.`);
	}

	const timeoutMs = Number(value);
	if (timeoutMs > SIGN_IN_TIMING.capMs) {
		throw new Error(
			`studio-sign-in: --timeout must be at most ${SIGN_IN_TIMING.capMs.toString()} ms, not ${value}.`,
		);
	}

	return timeoutMs;
}

function eventLines(event: SignInEvent, hasCode: boolean): Array<string> {
	switch (event.type) {
		case "expired": {
			return ["The code expired before it was approved."];
		}
		case "sign-in-code": {
			const expiry = new Date(event.expiresAt);
			return [
				`Quick Sign-In code: ${event.code}`,
				`It expires at ${expiry.toISOString()}.`,
				"Approve it from a Roblox app or browser that is signed in to the account Studio should use.",
			];
		}
		case "signed-in": {
			return ["Studio is signed in."];
		}
		case "timed-out": {
			return [
				hasCode
					? "Studio did not sign in in time."
					: "Studio showed no sign-in state in time.",
			];
		}
	}
}

function reporter(writeLine: (line: string) => void): (event: SignInEvent) => void {
	let hasCode = false;
	return (event) => {
		for (const line of eventLines(event, hasCode)) {
			writeLine(line);
		}

		hasCode = true;
	};
}

async function signInHereAsync(
	machine: SignInCommandDependencies,
	{
		report,
		timeoutMs,
	}: { readonly report: (event: SignInEvent) => void; readonly timeoutMs: number },
): Promise<SignInEvent | undefined> {
	const { fileSystem, platform } = machine;
	if (platform !== "win32" && platform !== "darwin") {
		machine.writeLine("studio-sign-in needs Windows or macOS.");
		return undefined;
	}

	const environment = launchEnvironment(machine.environment, platform);
	const io = studioSignInIo({
		...machine,
		environment,
		logDirectory: studioLogDirectory({ environment, platform }),
		studioPath: discoverEnvironmentStudioPath({ environment, fileSystem, platform }),
	});
	const interrupted = new AbortController();
	using _interrupt = {
		[Symbol.dispose]: machine.watchInterrupt(() => {
			interrupted.abort();
		}),
	};
	return await signInStudioAsync({
		io,
		onEvent: report,
		signal: interrupted.signal,
		timing: { ...SIGN_IN_TIMING, capMs: timeoutMs },
	});
}

async function nextReplyAsync(
	replies: HostReplies,
	{ deadline, now }: { readonly deadline: number; readonly now: () => number },
): Promise<StudioHostMessage | undefined> {
	try {
		return await replies.nextAsync(deadline - now());
	} catch (err) {
		if (now() < deadline) {
			throw err;
		}

		return undefined;
	}
}

async function followHostAsync(
	replies: HostReplies,
	{
		deadline,
		machine,
		report,
	}: {
		readonly deadline: number;
		readonly machine: SignInCommandDependencies;
		readonly report: (event: SignInEvent) => void;
	},
): Promise<SignInEvent> {
	for (;;) {
		const message =
			(await nextReplyAsync(replies, { deadline, now: machine.now })) ?? TIMED_OUT;
		if (!isSignInEvent(message)) {
			throw new Error(`studio-host sent ${message.type} during a sign-in.`);
		}

		report(message);
		if (message.type !== "sign-in-code") {
			return message;
		}
	}
}

async function signInThroughHostAsync(
	{ socket, token }: StudioHostSocket,
	options: {
		readonly machine: SignInCommandDependencies;
		readonly report: (event: SignInEvent) => void;
		readonly timeoutMs: number;
	},
): Promise<SignInEvent> {
	const channel = clientChannel(socket);
	const replies = new HostReplies(channel);
	const { machine, timeoutMs } = options;
	const deadline = machine.now() + timeoutMs;
	try {
		await greetStudioHostAsync(
			{ channel, replies },
			{ replyTimeoutMs: timeoutMs, token, version: VERSION },
		);
		channel.send({ type: "sign-in" });
		return await followHostAsync(replies, { ...options, deadline });
	} finally {
		channel.destroy();
	}
}

// Stryker disable all: the unit spec passes its own machine
/* v8 ignore start -- machine adapters. */
export const NODE_SIGN_IN_DEPENDENCIES: SignInCommandDependencies = {
	acquireSignInGateAsync,
	childProcess: nodeChildProcessRunner,
	connect: connectToPipeAsync,
	environment: process.env,
	fileSystem: nodeFileSystem,
	launch: launchStudioProcess,
	now: Date.now,
	platform: process.platform,
	sleepAsync: delay,
	stateDirectory: join(tmpdir(), "jest-roblox-studio-sign-in"),
	watchInterrupt: watchStudioInterrupt,
	writeLine: (line) => {
		process.stdout.write(`${line}\n`);
	},
};

/**
 * Run the `studio-sign-in` command on this machine.
 *
 * @param args - The arguments after `studio-sign-in`.
 * @returns 0 when Studio is signed in, else 1.
 */
export async function runStudioSignInAsync(args: Array<string>): Promise<number> {
	return runStudioSignInCommandAsync(args, NODE_SIGN_IN_DEPENDENCIES);
}
/* v8 ignore stop -- end of the adapter. */
// Stryker restore all
