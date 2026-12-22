import { type } from "arktype";
import type { Duplex } from "node:stream";
import type { WritableDeep } from "type-fest";

import type { SignInEvent } from "../studio-sign-in/sign-in.ts";

/** The `studioHost` values. */
export const STUDIO_HOST_MODES = ["auto", "off"] as const;

const DEFAULT_STUDIO_HOST_PIPE = "\\\\.\\pipe\\jest-roblox-studio-host";

export const STUDIO_HOST_PIPE_ENV = "JEST_ROBLOX_STUDIO_HOST_PIPE";

export const STUDIO_HOST_TOKEN_FILE_ENV = "JEST_ROBLOX_STUDIO_HOST_TOKEN_FILE";

const PIPE_PREFIX = "\\\\.\\pipe\\";
const TOKEN_FILE_NAME = "jest-roblox\\studio-host.token";
const DEFAULT_PROGRAM_DATA = "C:\\ProgramData";
const MAX_CLIENT_LINE_LENGTH = 64 * 1024;

export type StudioHostClientMessage =
	| { readonly graceCapMs: number; readonly type: "release" }
	| {
			readonly headed: boolean;
			readonly hidden: boolean;
			readonly placeFile: string;
			readonly runScriptFile: string;
			readonly type: "launch";
	  }
	| { readonly token: string; readonly type: "hello"; readonly version: string }
	| { readonly type: "kill" }
	| { readonly type: "prepare" }
	| { readonly type: "sign-in" };

export type StudioHostMessage =
	| SignInEvent
	| { readonly data: string; readonly type: "output" }
	| {
			readonly manualPlugins: ReadonlyArray<string>;
			readonly pluginKey?: string;
			readonly type: "prepared";
	  }
	| { readonly message: string; readonly type: "error" }
	| { readonly name: string; readonly text: string; readonly type: "log" }
	| { readonly type: "exit" }
	| { readonly type: "ready" }
	| { readonly type: "started" }
	| { readonly type: "studio-exit" };

export type LaunchMessage = Extract<StudioHostClientMessage, { type: "launch" }>;

export type HostSideChannel = LineChannel<StudioHostClientMessage, StudioHostMessage>;

export type ClientSideChannel = LineChannel<StudioHostMessage, StudioHostClientMessage>;

interface LineChannel<Incoming, Outgoing> {
	close: () => void;
	destroy: () => void;
	onClose: (listener: () => void) => void;
	onMessage: (listener: (message: Incoming) => void) => void;
	send: (message: Outgoing) => void;
}

const clientMessageSchema = type.declare<StudioHostClientMessage>().type(
	type({
		token: "string",
		type: "'hello'",
		version: "string",
	})
		.or({ type: "'prepare'" })
		.or({ type: "'sign-in'" })
		.or({
			headed: "boolean",
			hidden: "boolean",
			placeFile: "string",
			runScriptFile: "string",
			type: "'launch'",
		})
		.or({ type: "'kill'" })
		.or({ graceCapMs: "number.integer >= 0", type: "'release'" }),
);

const hostMessageSchema = type
	.declare<WritableDeep<StudioHostMessage>, { side: "out" }>()
	.type(
		type({ type: "'ready'" })
			.or({ message: "string", type: "'error'" })
			.or({ "manualPlugins": "string[]", "pluginKey?": "string", "type": "'prepared'" })
			.or({ type: "'started'" })
			.or({ data: "string", type: "'output'" })
			.or({ name: "string", text: "string", type: "'log'" })
			.or({ type: "'studio-exit'" })
			.or({ type: "'exit'" })
			.or({ code: "string", expiresAt: "number", type: "'sign-in-code'" })
			.or({ type: "'signed-in' | 'expired' | 'timed-out'" }),
	);

export function isSignInEvent(message: StudioHostMessage): message is SignInEvent {
	switch (message.type) {
		case "error":
		case "exit":
		case "log":
		case "output":
		case "prepared":
		case "ready":
		case "started":
		case "studio-exit": {
			return false;
		}
		case "expired":
		case "sign-in-code":
		case "signed-in":
		case "timed-out": {
			return true;
		}
	}
}

export function studioHostPipePath(name: string | undefined): string {
	if (name === undefined || name === "") {
		return DEFAULT_STUDIO_HOST_PIPE;
	}

	return name.startsWith(PIPE_PREFIX) ? name : `${PIPE_PREFIX}${name}`;
}

export function defaultStudioHostTokenFile(environment: NodeJS.ProcessEnv): string {
	const programData = environment["ProgramData"];
	const root =
		programData === undefined || programData === "" ? DEFAULT_PROGRAM_DATA : programData;
	return `${root}\\${TOKEN_FILE_NAME}`;
}

export function hostChannel(socket: Duplex): HostSideChannel {
	return lineChannel(socket, {
		maxLineLength: MAX_CLIENT_LINE_LENGTH,
		parse: (value) => clientMessageSchema(value),
	});
}

export function clientChannel(socket: Duplex): ClientSideChannel {
	return lineChannel(socket, {
		maxLineLength: Infinity,
		parse: (value) => hostMessageSchema(value),
	});
}

function readLines(
	socket: Duplex,
	{ maxLineLength, onLine }: { maxLineLength: number; onLine: (line: string) => boolean },
): void {
	let buffered = "";
	socket.setEncoding("utf8");
	socket.on("data", (chunk: string) => {
		buffered += chunk;
		let newline = buffered.indexOf("\n");
		while (newline !== -1) {
			const line = buffered.slice(0, newline);
			buffered = buffered.slice(newline + 1);
			if (!onLine(line)) {
				socket.destroy();
				return;
			}

			newline = buffered.indexOf("\n");
		}

		if (buffered.length > maxLineLength) {
			socket.destroy();
		}
	});
}

function parseLine<T>(line: string, parse: (value: JSONValue) => T | type.errors): T | undefined {
	let value: JSONValue;
	try {
		value = JSON.parse(line);
	} catch {
		return undefined;
	}

	const message = parse(value);
	return message instanceof type.errors ? undefined : message;
}

function dispatchLine<Incoming>({
	line,
	listeners,
	parse,
}: {
	readonly line: string;
	readonly listeners: ReadonlyArray<(message: Incoming) => void>;
	readonly parse: (value: JSONValue) => Incoming | type.errors;
}): boolean {
	const message = parseLine(line, parse);
	if (message === undefined) {
		return false;
	}

	for (const listener of listeners) {
		listener(message);
	}

	return true;
}

function socketControls<Incoming, Outgoing>(
	socket: Duplex,
	listeners: Array<(message: Incoming) => void>,
): LineChannel<Incoming, Outgoing> {
	return {
		close: () => {
			socket.end();
		},
		destroy: () => {
			socket.destroy();
		},
		onClose: (listener) => {
			socket.once("close", listener);
		},
		onMessage: (listener) => {
			listeners.push(listener);
		},
		send: (message) => {
			if (!socket.destroyed && socket.writable) {
				socket.write(`${JSON.stringify(message)}\n`);
			}
		},
	};
}

function lineChannel<Incoming, Outgoing>(
	socket: Duplex,
	{
		maxLineLength,
		parse,
	}: {
		readonly maxLineLength: number;
		readonly parse: (value: JSONValue) => Incoming | type.errors;
	},
): LineChannel<Incoming, Outgoing> {
	const listeners: Array<(message: Incoming) => void> = [];
	socket.on("error", () => {
		socket.destroy();
	});
	socket.on("end", () => {
		socket.end();
	});
	readLines(socket, {
		maxLineLength,
		onLine: (line) => dispatchLine({ line, listeners, parse }),
	});
	return socketControls(socket, listeners);
}
