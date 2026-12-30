import { type } from "arktype";
import type buffer from "node:buffer";
import type { WebSocket, WebSocketServer } from "ws";

import { type HelloFrame, helloFrameSchema } from "../../../protocol/backends/studio.ts";
import { VERSION } from "../../../version.ts";

const PLUGIN_HELLO_GRACE_MS = 750;

export interface PluginCandidate {
	hello: HelloFrame | undefined;
	socket: WebSocket;
}

export interface PluginSelectionRequest {
	connectTimeoutMs: number;
	expectedVersion: number;
	graceMs?: number | undefined;
}

export type PluginSelection =
	| {
			candidates: Array<PluginCandidate>;
			kind: "incompatible";
	  }
	| {
			kind: "no-connection";
	  }
	| {
			kind: "selected";
			socket: WebSocket;
	  };

export class PluginConnectionPool {
	private readonly candidates = new Map<WebSocket, PluginCandidate>();

	private abort: (() => void) | undefined;
	private connectTimer: NodeJS.Timeout | undefined;
	private graceTimer: NodeJS.Timeout | undefined;
	private notify: (() => void) | undefined;

	constructor(wss: WebSocketServer) {
		// Build the pool before anything connects: a socket announces only once.
		wss.on("connection", (socket) => {
			this.track(socket);
		});
	}

	public abortSelection(): void {
		this.abort?.();
	}

	public async selectAsync({
		connectTimeoutMs,
		expectedVersion,
		graceMs = PLUGIN_HELLO_GRACE_MS,
	}: PluginSelectionRequest): Promise<PluginSelection> {
		return new Promise((resolve) => {
			const settle = (selection: PluginSelection): void => {
				clearTimeout(this.connectTimer);
				clearTimeout(this.graceTimer);
				this.graceTimer = undefined;
				this.abort = undefined;
				this.notify = undefined;
				resolve(selection);
			};

			this.connectTimer = setTimeout(() => {
				settle(this.closedWindowOutcome());
			}, connectTimeoutMs);

			this.abort = () => {
				settle({ kind: "no-connection" });
			};

			this.notify = () => {
				this.checkSelection({ expectedVersion, graceMs, settle });
			};

			this.notify();
		});
	}

	private checkSelection({
		expectedVersion,
		graceMs,
		settle,
	}: {
		expectedVersion: number;
		graceMs: number;
		settle: (selection: PluginSelection) => void;
	}): void {
		const matched = this.findMatch(expectedVersion);
		if (matched !== undefined) {
			settle({ kind: "selected", socket: matched });
			return;
		}

		if (this.graceTimer !== undefined || this.candidates.size === 0) {
			return;
		}

		clearTimeout(this.connectTimer);
		this.connectTimer = undefined;

		this.graceTimer = setTimeout(() => {
			settle(this.closedWindowOutcome());
		}, graceMs);
	}

	private closedWindowOutcome(): PluginSelection {
		const candidates = [...this.candidates.values()];
		return candidates.length > 0
			? { candidates, kind: "incompatible" }
			: { kind: "no-connection" };
	}

	private findMatch(expectedVersion: number): undefined | WebSocket {
		for (const candidate of this.candidates.values()) {
			if (candidate.hello?.protocolVersion === expectedVersion) {
				return candidate.socket;
			}
		}

		return undefined;
	}

	private record(socket: WebSocket, data: buffer.Buffer): void {
		const candidate = this.candidates.get(socket);
		if (candidate === undefined || candidate.hello !== undefined) {
			return;
		}

		const hello = helloFrameSchema(decodeFrame(data));
		if (hello instanceof type.errors) {
			return;
		}

		candidate.hello = hello;
		this.notify?.();
	}

	private track(socket: WebSocket): void {
		if (this.candidates.has(socket)) {
			return;
		}

		this.candidates.set(socket, { hello: undefined, socket });

		socket.on("message", (data: buffer.Buffer) => {
			this.record(socket, data);
		});

		socket.on("close", () => {
			this.candidates.delete(socket);
		});

		this.notify?.();
	}
}

export function closePluginServer(wss: WebSocketServer): void {
	for (const client of wss.clients) {
		client.terminate();
	}

	wss.close();
}

export function describePluginMismatch(
	candidates: Array<PluginCandidate>,
	expectedVersion: number,
): string {
	const lines = candidates.map((candidate) => `  - ${describeCandidate(candidate)}`);

	return (
		"No compatible jest-roblox Studio plugin. This CLI speaks protocol " +
		`v${expectedVersion.toString()}, and the ${candidates.length.toString()} plugin ` +
		`connection(s) on this port report:\n${lines.join("\n")}\n` +
		`Install the JestRobloxRunner.rbxm shipped with jest-roblox ${VERSION}, ` +
		"and remove the other copies from your Studio plugins folder."
	);
}

function decodeFrame(data: buffer.Buffer): JSONValue | undefined {
	try {
		return JSON.parse(data.toString());
	} catch {
		return undefined;
	}
}

function describeCandidate({ hello }: PluginCandidate): string {
	if (hello === undefined) {
		return "a plugin that sent no handshake (it predates the handshake entirely)";
	}

	const name = hello.pluginName ?? "unnamed plugin";
	const protocol = `protocol v${hello.protocolVersion.toString()}`;
	if (hello.pluginVersion === undefined) {
		return `${name} (${protocol}, version not reported)`;
	}

	return `${name} ${hello.pluginVersion} (${protocol})`;
}
