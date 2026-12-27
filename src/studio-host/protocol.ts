import { type } from "arktype";
import type { Duplex } from "node:stream";

import type { SignInEvent } from "../studio-sign-in/sign-in.ts";
import type { StudioHostClientMessage, StudioHostMessage } from "./messages.ts";
import { clientMessageSchema, hostMessageSchema } from "./messages.ts";

/** The `studioHost` values. */
export const STUDIO_HOST_MODES = ["auto", "off"] as const;

const DEFAULT_STUDIO_HOST_PIPE = "\\\\.\\pipe\\jest-roblox-studio-host";

export const STUDIO_HOST_PIPE_ENV = "JEST_ROBLOX_STUDIO_HOST_PIPE";

export const STUDIO_HOST_TOKEN_FILE_ENV = "JEST_ROBLOX_STUDIO_HOST_TOKEN_FILE";

const PIPE_PREFIX = "\\\\.\\pipe\\";
const TOKEN_FILE_NAME = "jest-roblox\\studio-host.token";
const DEFAULT_PROGRAM_DATA = "C:\\ProgramData";
const MAX_CLIENT_LINE_LENGTH = 64 * 1024;
const MAX_GREETED_CLIENT_LINE_LENGTH = 256 * 1024 * 1024;
const MESSAGE_KIND = /^[a-z][a-z-]{0,31}$/u;

export type HostSideChannel = LineChannel<StudioHostClientMessage, StudioHostMessage> & {
	readonly markGreeted: () => void;
};

export type ClientSideChannel = LineChannel<StudioHostMessage, StudioHostClientMessage>;

interface LineChannel<Incoming, Outgoing> {
	close: () => void;
	destroy: () => void;
	onClose: (listener: () => void) => void;
	onMessage: (listener: (message: Incoming) => void) => void;
	send: (message: Outgoing) => void;
}

interface LineLimit {
	maxLineLength: number;
}

interface RefusalState {
	isGreeted: boolean;
	isRefused: boolean;
}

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

/**
 * The token file that the Studio Host and its clients read when no option or
 * environment variable names one.
 *
 * @param environment - The environment that gives `ProgramData`.
 * @returns The path of `jest-roblox\studio-host.token` under `ProgramData`.
 */
export function defaultStudioHostTokenFile(environment: NodeJS.ProcessEnv): string {
	const programData = environment["ProgramData"];
	const root =
		programData === undefined || programData === "" ? DEFAULT_PROGRAM_DATA : programData;
	return `${root}\\${TOKEN_FILE_NAME}`;
}

export function hostChannel(socket: Duplex): HostSideChannel {
	const limit = { maxLineLength: MAX_CLIENT_LINE_LENGTH };
	const state: RefusalState = { isGreeted: false, isRefused: false };
	const channel: LineChannel<StudioHostClientMessage, StudioHostMessage> = lineChannel(socket, {
		limit,
		onUnreadable: (value) => refuseAfterHello({ channel, state }, value),
		parse: (value) => clientMessageSchema(value),
	});
	return {
		...channel,
		markGreeted: () => {
			state.isGreeted = true;
			limit.maxLineLength = MAX_GREETED_CLIENT_LINE_LENGTH;
		},
		onMessage: (listener) => {
			channel.onMessage((message) => {
				if (!state.isRefused) {
					listener(message);
				}
			});
		},
	};
}

export function clientChannel(socket: Duplex): ClientSideChannel {
	return lineChannel(socket, {
		limit: { maxLineLength: Infinity },
		parse: (value) => hostMessageSchema(value),
	});
}

function unreadableMessage(value: JSONValue | undefined): string {
	const kind =
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		typeof value["type"] === "string" &&
		MESSAGE_KIND.test(value["type"])
			? `a ${value["type"]} message`
			: "a message";
	return `studio-host: this run sent ${kind} that the host cannot read. Run the same jest-roblox version on both.`;
}

function refuseAfterHello(
	{
		channel,
		state,
	}: {
		readonly channel: LineChannel<StudioHostClientMessage, StudioHostMessage>;
		readonly state: RefusalState;
	},
	value: JSONValue | undefined,
): boolean {
	if (!state.isGreeted) {
		return false;
	}

	state.isRefused = true;
	channel.send({ message: unreadableMessage(value), type: "error" });
	channel.close();
	return true;
}

function readLines(
	socket: Duplex,
	{ limit, onLine }: { readonly limit: LineLimit; readonly onLine: (line: string) => boolean },
): void {
	let pending: Array<string> = [];
	let pendingLength = 0;
	socket.setEncoding("utf8");
	socket.on("data", (chunk: string) => {
		let start = 0;
		let newline = chunk.indexOf("\n");
		while (newline !== -1) {
			if (pendingLength + newline - start > limit.maxLineLength) {
				socket.destroy();
				return;
			}

			pending.push(chunk.slice(start, newline));
			const line = pending.join("");
			pending = [];
			pendingLength = 0;
			if (!onLine(line)) {
				socket.destroy();
				return;
			}

			start = newline + 1;
			newline = chunk.indexOf("\n", start);
		}

		pending.push(chunk.slice(start));
		pendingLength += chunk.length - start;
		if (pendingLength > limit.maxLineLength) {
			socket.destroy();
		}
	});
}

function parseJson(line: string): JSONValue | undefined {
	try {
		return JSON.parse(line);
	} catch {
		return undefined;
	}
}

function dispatchLine<Incoming>({
	line,
	listeners,
	onUnreadable,
	parse,
}: {
	readonly line: string;
	readonly listeners: ReadonlyArray<(message: Incoming) => void>;
	readonly onUnreadable: ((value: JSONValue | undefined) => boolean) | undefined;
	readonly parse: (value: JSONValue) => Incoming | type.errors;
}): boolean {
	const value = parseJson(line);
	const message = value === undefined ? undefined : parse(value);
	if (message === undefined || message instanceof type.errors) {
		return onUnreadable?.(value) ?? false;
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
		limit,
		onUnreadable,
		parse,
	}: {
		readonly limit: LineLimit;
		readonly onUnreadable?: (value: JSONValue | undefined) => boolean;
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
		limit,
		onLine: (line) => dispatchLine({ line, listeners, onUnreadable, parse }),
	});
	return socketControls(socket, listeners);
}
