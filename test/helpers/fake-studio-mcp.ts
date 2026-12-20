import { createFakeChild, type FakeChild } from "@isentinel/dev-vitest-utils";

import { type } from "arktype";
import type { Buffer } from "node:buffer";

export interface FakeStudioMcp {
	readonly calls: Array<ToolCall>;
	readonly child: FakeChild;
	readonly methods: Array<string>;
}

export interface FakeStudioMcpOptions {
	readonly ignoreStdinEnd?: true;
	readonly initializeError?: string;
	readonly onTool: (call: ToolCall) => Promise<ToolReply> | ToolReply;
}

export interface FakeStudio {
	readonly id: string;
	readonly child: FakeChild;
	closed: boolean;
	readonly fileName: string;
	readonly scripts: Array<string>;
}

export interface FakeHeadlessHost {
	readonly proxies: Array<FakeStudioMcp>;
	readonly runner: {
		readonly execFile: (...args: Array<unknown>) => void;
		readonly spawn: (command: string, args: ReadonlyArray<string>) => FakeChild;
	};
	readonly spawns: Array<ReadonlyArray<string>>;
	readonly studios: Array<FakeStudio>;
}

export interface FakeHeadlessHostOptions {
	readonly foreignStudios?: ReadonlyArray<{ id: string; name: string }>;
	readonly onExecFile?: (...args: Array<unknown>) => void;
	readonly onScript: (script: string, studio: FakeStudio) => Error | ReadonlyArray<string>;
}

interface ToolCall {
	readonly name: string;
	readonly arguments: Record<string, unknown>;
}

type ToolReply = { readonly error: string } | { readonly isError?: true; readonly text: string };

interface HostState {
	readonly foreignStudios: ReadonlyArray<{ id: string; name: string }>;
	readonly onScript: FakeHeadlessHostOptions["onScript"];
	readonly results: Map<string, string>;
}

const requestSchema = type({
	"id?": "number",
	"method": "string",
	"params?": "object",
});

type JsonRpcRequest = typeof requestSchema.infer;

const toolParametersSchema = type({ name: "string", arguments: "Record<string, unknown>" });

const SCRIPT_START = "local __jestRobloxOutputs = table.pack((function(...)\n";
const SCRIPT_END = "\nend)())";
const SUB_CALL = /string\.sub\(_G\.__jestRobloxResult, (\d+), (\d+)\)/;
const PATH_SEPARATOR = /[/\\]/;
const RETURNED_STRING = /^return "(.*)"$/;

export function createFakeStudioMcp(options: FakeStudioMcpOptions): FakeStudioMcp {
	const fake: FakeStudioMcp = {
		calls: [],
		child: createFakeChild({ closeOnKill: true }),
		methods: [],
	};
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

export function createFakeHeadlessHost({
	foreignStudios = [],
	onExecFile = () => {
		throw new Error("The fake host runs no execFile");
	},
	onScript,
}: FakeHeadlessHostOptions): FakeHeadlessHost {
	const state = {
		foreignStudios,
		onScript,
		results: new Map<string, string>(),
	} satisfies HostState;
	const host: FakeHeadlessHost = {
		proxies: [],
		runner: {
			execFile: onExecFile,
			spawn: (command, args) => {
				host.spawns.push([command, ...args]);
				return args.includes("--stdio") ? startMcp(host, state) : startStudio(host, args);
			},
		},
		spawns: [],
		studios: [],
	};
	return host;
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

function listStudios(host: FakeHeadlessHost, state: HostState): ToolReply {
	const ours = host.studios
		.filter(({ closed }) => !closed)
		.map(({ id, fileName }) => {
			return {
				id,
				name: null,
				file: fileName,
				headless: true,
				mode: "Edit",
				persistedToCloud: false,
			};
		});
	const others = state.foreignStudios.map((studio) => ({ ...studio, mode: "Edit" }));
	return { text: JSON.stringify({ studios: [...others, ...ours] }) };
}

function marked(value: string): ToolReply {
	return { text: `|${value}` };
}

function executeLuau(
	state: HostState,
	{ code, studio }: { code: string; studio: FakeStudio },
): ToolReply {
	if (code.startsWith(SCRIPT_START)) {
		const script = code.slice(SCRIPT_START.length, code.indexOf(SCRIPT_END));
		studio.scripts.push(script);
		const outputs = state.onScript(script, studio);
		if (outputs instanceof Error) {
			return { isError: true, text: `AssistantCommand:1: ${outputs.message}` };
		}

		const encoded = JSON.stringify(outputs);
		state.results.set(studio.id, encoded);
		return marked(encoded.length.toString());
	}

	const sub = SUB_CALL.exec(code);
	if (sub !== null) {
		const encoded = state.results.get(studio.id) ?? "";
		return marked(encoded.slice(Number(sub[1]) - 1, Number(sub[2])));
	}

	const returned = RETURNED_STRING.exec(code)?.[1];
	return { text: returned ?? "nil" };
}

function answerTool(host: FakeHeadlessHost, state: HostState, call: ToolCall): ToolReply {
	if (call.name === "list_roblox_studios") {
		return listStudios(host, state);
	}

	const studioId = call.arguments["studio_id"];
	const studio = host.studios.find(({ id, closed }) => id === studioId && !closed);
	if (studio === undefined) {
		return { isError: true, text: `No Studio ${String(studioId)}` };
	}

	if (call.name === "execute_luau") {
		return executeLuau(state, { code: String(call.arguments["code"]), studio });
	}

	if (call.name === "close_place") {
		studio.closed = true;
		studio.child.emit("close", 0);
		return {
			text: JSON.stringify({
				closed: true,
				note: "This Studio's session is ending, so its studio_id stops working.",
			}),
		};
	}

	return { error: `The fake has no tool ${call.name}` };
}

function startMcp(host: FakeHeadlessHost, state: HostState): FakeChild {
	const mcp = createFakeStudioMcp({ onTool: (call) => answerTool(host, state, call) });
	host.proxies.push(mcp);
	return mcp.child;
}

function startStudio(host: FakeHeadlessHost, args: ReadonlyArray<string>): FakeChild {
	const place = args[args.indexOf("-localPlaceFile") + 1] ?? "";
	const studio: FakeStudio = {
		id: `studio-${host.studios.length.toString()}`,
		child: createFakeChild({ pid: 100 + host.studios.length }),
		closed: false,
		fileName: place.split(PATH_SEPARATOR).at(-1) ?? "",
		scripts: [],
	};
	host.studios.push(studio);
	return studio.child;
}
