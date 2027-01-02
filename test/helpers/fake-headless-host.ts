import { createFakeChild, type FakeChild } from "@isentinel/dev-vitest-utils";

import type { ChildProcess } from "node:child_process";

import {
	createFakeStudioMcp,
	type FakeStudioMcp,
	type ToolCall,
	type ToolReply,
} from "#test/helpers/fake-studio-mcp.ts";

export interface FakeStudio {
	readonly id: string;
	readonly child: FakeChild;
	closed: boolean;
	readonly commandLine: string;
	ended: boolean;
	readonly fileName: string;
	ignoresKill: boolean;
	lingersAfterClose: boolean;
	listing: "headless" | "unlisted" | "windowed";
	refusesClose: boolean;
	readonly scripts: Array<string>;
}

export interface FakeHeadlessHost {
	readonly proxies: Array<FakeStudioMcp>;
	readonly runner: {
		readonly execFile: (...args: Array<unknown>) => void;
		readonly execFileSync: (command: string, args: ReadonlyArray<string>) => string;
		readonly spawn: (command: string, args: ReadonlyArray<string>) => FakeChild;
	};
	readonly spawns: Array<ReadonlyArray<string>>;
	readonly studios: Array<FakeStudio>;
}

export interface FakeHeadlessHostOptions {
	readonly foreignStudios?: ReadonlyArray<{ id: string; name: string }>;
	readonly onExecFile?: (...args: Array<unknown>) => void;
	readonly onScript: (script: string, studio: FakeStudio) => Promise<ScriptReply> | ScriptReply;
	readonly onStudioStart?: (studio: FakeStudio) => void;
}

type ScriptReply = Error | ReadonlyArray<string>;

interface HostState {
	readonly foreignStudios: ReadonlyArray<{ id: string; name: string }>;
	readonly onScript: FakeHeadlessHostOptions["onScript"];
	readonly onStudioStart: FakeHeadlessHostOptions["onStudioStart"];
	readonly results: Map<string, string>;
}

const SCRIPT_START = "local __jestRobloxOutputs = table.pack((function(...)\n";
const SCRIPT_END = "\nend)())";
const SUB_CALL = /string\.sub\(_G\.__jestRobloxResult, (\d+), (\d+)\)/;
const PATH_SEPARATOR = /[/\\]/;
const RETURNED_STRING = /^return "(.*)"$/;

export function createFakeHeadlessHost({
	foreignStudios = [],
	onExecFile = () => {
		throw new Error("The fake host runs no execFile");
	},
	onScript,
	onStudioStart,
}: FakeHeadlessHostOptions): FakeHeadlessHost {
	const state = {
		foreignStudios,
		onScript,
		onStudioStart,
		results: new Map<string, string>(),
	} satisfies HostState;
	const host: FakeHeadlessHost = {
		proxies: [],
		runner: {
			execFile: onExecFile,
			execFileSync: (command, args) => runKillCommand(host, { args, command }),
			spawn: (command, args) => {
				host.spawns.push([command, ...args]);
				return args.includes("--stdio")
					? startMcp(host, state)
					: startStudio(host, { args, command, state });
			},
		},
		spawns: [],
		studios: [],
	};
	return host;
}

function listStudios(host: FakeHeadlessHost, state: HostState): ToolReply {
	const ours = host.studios
		.filter(({ closed, ended, listing }) => !closed && !ended && listing !== "unlisted")
		.map(({ id, fileName, listing }) => {
			return {
				id,
				name: null,
				file: fileName,
				mode: "Edit",
				persistedToCloud: false,
				...(listing === "headless" ? { headless: true } : {}),
			};
		});
	const others = state.foreignStudios.map((studio) => ({ ...studio, mode: "Edit" }));
	return { text: JSON.stringify({ studios: [...others, ...ours] }) };
}

function marked(value: string): ToolReply {
	return { text: `|${value}` };
}

async function executeLuauAsync(
	state: HostState,
	{ code, studio }: { code: string; studio: FakeStudio },
): Promise<ToolReply> {
	if (code.startsWith(SCRIPT_START)) {
		const script = code.slice(SCRIPT_START.length, code.indexOf(SCRIPT_END));
		studio.scripts.push(script);
		const outputs = await state.onScript(script, studio);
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

function closePlace(studio: FakeStudio): ToolReply {
	if (studio.refusesClose) {
		return { isError: true, text: "close_place timed out" };
	}

	studio.closed = true;
	if (studio.lingersAfterClose) {
		setImmediate(() => {
			studio.child.emit("close", 0, null);
		});
	} else {
		studio.child.emit("close", 0, null);
	}

	return {
		text: JSON.stringify({
			closed: true,
			note: "This Studio's session is ending, so its studio_id stops working.",
		}),
	};
}

async function answerToolAsync(
	host: FakeHeadlessHost,
	state: HostState,
	call: ToolCall,
): Promise<ToolReply> {
	if (call.name === "list_roblox_studios") {
		return listStudios(host, state);
	}

	const studioId = call.arguments["studio_id"];
	const studio = host.studios.find(({ id, closed, ended }) => {
		return id === studioId && !closed && !ended;
	});
	if (studio === undefined) {
		return { isError: true, text: `No Studio ${String(studioId)}` };
	}

	if (call.name === "execute_luau") {
		return executeLuauAsync(state, { code: String(call.arguments["code"]), studio });
	}

	if (call.name === "close_place") {
		return closePlace(studio);
	}

	return { error: `The fake has no tool ${call.name}` };
}

function startMcp(host: FakeHeadlessHost, state: HostState): FakeChild {
	const mcp = createFakeStudioMcp({
		onTool: async (call) => answerToolAsync(host, state, call),
	});
	host.proxies.push(mcp);
	return mcp.child;
}

function runKillCommand(
	host: FakeHeadlessHost,
	{ args, command }: { args: ReadonlyArray<string>; command: string },
): string {
	const live = host.studios.filter(({ ended }) => !ended);
	if (command === "/bin/ps") {
		return live
			.map(({ child, commandLine }) => {
				return `${String(child.pid)} 1 ${String(child.pid)} S ${commandLine}`;
			})
			.join("\n");
	}

	const target = command.endsWith("taskkill.exe")
		? Number(args[args.indexOf("/PID") + 1])
		: Math.abs(Number(args.at(-1)));
	const studio = live.find(({ child }) => child.pid === target);
	if (studio === undefined && command === "/bin/kill") {
		throw new Error(`kill: (${String(target)}) - No such process`);
	}

	studio?.child.kill("SIGKILL");
	return "";
}

function killableChild(pid: number, ignoresKill: () => boolean): FakeChild {
	const child: FakeChild &
		Pick<ChildProcess, "exitCode" | "signalCode" | "unref"> & { isUnreferenced: boolean } =
		Object.assign(createFakeChild({ pid }), {
			exitCode: null,
			isUnreferenced: false,
			signalCode: null,
			unref: () => {
				child.isUnreferenced = true;
			},
		});
	child.on("close", (code: null | number, signal: NodeJS.Signals | null) => {
		Object.assign(child, { exitCode: code, signalCode: signal });
	});
	return Object.assign(child, {
		kill: (signal?: NodeJS.Signals | number) => {
			child.kills.push(signal);
			if (!ignoresKill()) {
				queueMicrotask(() => {
					child.emit("close", null, signal);
				});
			}

			return true;
		},
	});
}

function startStudio(
	host: FakeHeadlessHost,
	{ args, command, state }: { args: ReadonlyArray<string>; command: string; state: HostState },
): FakeChild {
	const place = args[args.indexOf("-localPlaceFile") + 1] ?? "";
	const studio: FakeStudio = {
		id: `studio-${host.studios.length.toString()}`,
		child: killableChild(100 + host.studios.length, () => studio.ignoresKill),
		closed: false,
		commandLine: [command, ...args].join(" "),
		ended: false,
		fileName: place.split(PATH_SEPARATOR).at(-1) ?? "",
		ignoresKill: false,
		lingersAfterClose: false,
		listing: "headless",
		refusesClose: false,
		scripts: [],
	};
	studio.child.on("close", () => {
		studio.ended = true;
	});
	host.studios.push(studio);
	state.onStudioStart?.(studio);
	return studio.child;
}
