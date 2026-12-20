import { createFakeChild, type FakeChild } from "@isentinel/dev-vitest-utils";

import { type } from "arktype";
import type { Buffer } from "node:buffer";

export interface ToolCall {
	readonly name: string;
	readonly arguments: Record<string, unknown>;
}

export interface FakeStudioMcp {
	readonly calls: Array<ToolCall>;
	readonly child: McpProcess;
	ended: boolean;
	readonly methods: Array<string>;
}

export type ToolReply =
	| { readonly error: string }
	| { readonly isError?: true; readonly text: string };

export interface FakeStudioMcpOptions {
	readonly ignoresKill?: true;
	readonly ignoreStdinEnd?: true;
	readonly initializeError?: string;
	readonly onTool: (call: ToolCall) => Promise<ToolReply> | ToolReply;
}

const requestSchema = type({
	"id?": "number",
	"method": "string",
	"params?": "object",
});

type JsonRpcRequest = typeof requestSchema.infer;

const toolParametersSchema = type({ name: "string", arguments: "Record<string, unknown>" });

type McpProcess = FakeChild & { isUnreferenced: boolean; unref: () => void };

export function createFakeStudioMcp(options: FakeStudioMcpOptions): FakeStudioMcp {
	const fake: FakeStudioMcp = {
		calls: [],
		child: mcpProcess(options),
		ended: false,
		methods: [],
	};
	fake.child.on("close", () => {
		fake.ended = true;
	});
	let buffered = "";
	fake.child.stdin.on("data", (chunk: Buffer) => {
		buffered += chunk.toString();
		const lines = buffered.split("\n");
		buffered = lines.pop() ?? "";
		for (const line of lines) {
			const request = requestSchema.assert(JSON.parse(line));
			fake.methods.push(request.method);
			void answerAsync(fake, { options, request });
		}
	});
	if (options.ignoreStdinEnd !== true) {
		fake.child.stdin.on("end", () => {
			fake.child.emit("close", 0);
		});
	}

	return fake;
}

function mcpProcess({ ignoresKill }: FakeStudioMcpOptions): McpProcess {
	const child: McpProcess = Object.assign(
		createFakeChild({ closeOnKill: ignoresKill !== true }),
		{
			isUnreferenced: false,
			unref: () => {
				child.isUnreferenced = true;
			},
		},
	);
	return child;
}

function reply(child: FakeChild, message: object): void {
	child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

function toResponse(id: number, result: ToolReply): object {
	if ("error" in result) {
		return { id, error: { code: -32_603, message: result.error } };
	}

	return {
		id,
		result: {
			content: [{ text: result.text, type: "text" }],
			...(result.isError === undefined ? {} : { isError: true }),
		},
	};
}

async function answerAsync(
	fake: FakeStudioMcp,
	{ options, request }: { options: FakeStudioMcpOptions; request: JsonRpcRequest },
): Promise<void> {
	const { id } = request;
	if (id === undefined) {
		return;
	}

	if (request.method === "initialize") {
		reply(
			fake.child,
			options.initializeError === undefined
				? { id, result: { capabilities: {}, protocolVersion: "2024-11-05" } }
				: { id, error: { code: -32_600, message: options.initializeError } },
		);
		return;
	}

	const call = toolParametersSchema.assert(request.params);
	fake.calls.push(call);
	reply(fake.child, toResponse(id, await options.onTool(call)));
}
