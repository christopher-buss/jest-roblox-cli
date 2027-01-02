import { type } from "arktype";
import type { Readable, Writable } from "node:stream";

import { raceLimitsAsync, settlesWithinAsync } from "./deadline.ts";

const PROTOCOL_VERSION = "2024-11-05";
const MCP_EXIT_GRACE_MS = 2000;
const LUAU_ERROR_PREFIX = /^(?:sabuiltin_\S*?:\d+:\s*|AssistantCommand:\d+:\s*)+/;

const responseSchema = type({
	"id": "number",
	"error?": { message: "string" },
	"result?": "unknown",
});

const toolResultSchema = type({
	"content": type({ text: "string" }).array(),
	"isError?": "boolean",
});

export interface McpClient {
	callToolAsync(name: string, args: Readonly<Record<string, unknown>>): Promise<string>;
	closeAsync(): Promise<void>;
	executeLuauAsync(request: ExecuteLuauRequest): Promise<string>;
}

export interface ConnectMcpOptions {
	readonly child: McpChild;
	readonly clientVersion: string;
	readonly signal: AbortSignal;
	readonly timeoutMs: number;
}

interface ExecuteLuauRequest {
	readonly code: string;
	readonly studioId: string;
	readonly timeoutMs?: number;
}

interface McpChild {
	kill(signal: NodeJS.Signals): boolean;
	on(event: "close", listener: (code: null | number) => void): unknown;
	on(event: "error", listener: (error: Error) => void): unknown;
	readonly stderr: Readable;
	readonly stdin: Writable;
	readonly stdout: Readable;
	unref(): void;
}

interface PendingCall {
	readonly reject: (error: Error) => void;
	readonly resolve: (result: unknown) => void;
}

class McpConnection implements McpClient {
	private readonly child: McpChild;
	private readonly exited: Promise<void>;
	private readonly pending = new Map<number, PendingCall>();

	private exitError: Error | undefined;
	private nextId = 1;

	constructor(child: McpChild) {
		this.child = child;
		this.exited = new Promise((resolve) => {
			child.on("close", (code) => {
				this.fail(new Error(`StudioMCP exited with code ${String(code)}`));
				resolve();
			});
			child.on("error", (error) => {
				this.fail(error);
				resolve();
			});
		});
		readLines(child.stdout, (line) => {
			this.receive(line);
		});
	}

	public abandon(): void {
		this.child.kill("SIGKILL");
		this.child.stdin.destroy();
		this.child.stdout.destroy();
		this.child.stderr.destroy();
		this.child.unref();
	}

	public async callToolAsync(
		name: string,
		args: Readonly<Record<string, unknown>>,
	): Promise<string> {
		const result = toolResultSchema.assert(
			await this.requestAsync("tools/call", { name, arguments: args }),
		);
		const text = result.content.map((part) => part.text).join("\n");
		if (result.isError === true) {
			throw new Error(`${name} failed: ${text.replace(LUAU_ERROR_PREFIX, "")}`);
		}

		return text;
	}

	public async closeAsync(): Promise<void> {
		if (this.hasExited()) {
			return;
		}

		this.child.stdin.end();
		if (await settlesWithinAsync(this.exited, MCP_EXIT_GRACE_MS)) {
			return;
		}

		this.child.kill("SIGTERM");
		if (!(await settlesWithinAsync(this.exited, MCP_EXIT_GRACE_MS))) {
			this.abandon();
		}
	}

	public async executeLuauAsync({
		code,
		studioId,
		timeoutMs,
	}: ExecuteLuauRequest): Promise<string> {
		return this.callToolAsync("execute_luau", {
			code,
			datamodel_type: "Edit",
			studio_id: studioId,
			...(timeoutMs === undefined ? {} : { timeout: Math.ceil(timeoutMs / 1000) }),
		});
	}

	public async initializeAsync(clientVersion: string): Promise<void> {
		await this.requestAsync("initialize", {
			capabilities: {},
			clientInfo: { name: "jest-roblox", version: clientVersion },
			protocolVersion: PROTOCOL_VERSION,
		});
		this.send({ method: "notifications/initialized", params: {} });
	}

	private fail(error: Error): void {
		this.exitError = error;
		for (const call of this.pending.values()) {
			call.reject(error);
		}

		// Stryker disable next-line CallExpression: a rejected call ignores a second reject, and no later call can register
		this.pending.clear();
	}

	private hasExited(): boolean {
		return this.exitError !== undefined;
	}

	private receive(line: string): void {
		const message = parseResponse(line);
		const call = message === undefined ? undefined : this.pending.get(message.id);
		if (message === undefined || call === undefined) {
			return;
		}

		// Stryker disable next-line CallExpression: ids never repeat, and a settled call ignores a second answer
		this.pending.delete(message.id);
		if (message.error === undefined) {
			call.resolve(message.result);
		} else {
			call.reject(new Error(`StudioMCP error: ${message.error.message}`));
		}
	}

	private async requestAsync(method: string, parameters: object): Promise<unknown> {
		if (this.exitError !== undefined) {
			throw this.exitError;
		}

		const id = this.nextId;
		this.nextId += 1;
		const response = new Promise<unknown>((resolve, reject) => {
			this.pending.set(id, { reject, resolve });
		});
		this.send({ id, method, params: parameters });
		return response;
	}

	private send(message: object): void {
		this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
	}
}

export async function connectMcpAsync({
	child,
	clientVersion,
	signal,
	timeoutMs,
}: ConnectMcpOptions): Promise<McpClient> {
	const connection = new McpConnection(child);
	try {
		await raceLimitsAsync(connection.initializeAsync(clientVersion), {
			signal,
			timeout: {
				error: () => new Error(`StudioMCP did not answer within ${String(timeoutMs)} ms`),
				ms: timeoutMs,
			},
		});
	} catch (err) {
		connection.abandon();
		throw err;
	}

	return connection;
}

function parseResponse(line: string): typeof responseSchema.infer | undefined {
	try {
		const response = responseSchema(JSON.parse(line));
		return response instanceof type.errors ? undefined : response;
	} catch {
		return undefined;
	}
}

function readLines(stream: Readable, onLine: (line: string) => void): void {
	let buffered = "";
	stream.setEncoding("utf-8");
	stream.on("data", (chunk: string) => {
		buffered += chunk;
		const end = buffered.lastIndexOf("\n") + 1;
		const complete = buffered.slice(0, end);
		buffered = buffered.slice(end);
		for (const line of complete.split("\n")) {
			onLine(line);
		}
	});
}
