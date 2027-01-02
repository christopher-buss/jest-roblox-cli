import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import * as path from "node:path";
import type { Duplex } from "node:stream";
import { vi } from "vitest";

import type {
	StudioCliLaunchRequest,
	StudioCliProcess,
} from "#src/backends/studio/cli/cli-types.ts";
import type { ChildProcessRunner } from "#src/process/child-process.ts";
import type { StudioHostDependencies } from "#src/studio-host/launch.ts";
import type { LaunchMessage, StudioHostClientMessage } from "#src/studio-host/messages.ts";
import { STUDIO_HOST_PROTOCOL } from "#src/studio-host/messages.ts";

export const CLIENT_SCRIPT = "C:/ci/work/.jest-roblox/studio-cli/bootstrap.server.luau";
export const STATE_DIRECTORY = path.resolve("/host/state");
export const HOST_LOGS = path.resolve("/host/logs");
export const RUN_DIRECTORY = path.join(STATE_DIRECTORY, "runs", "run-1");

export interface FakeStudio {
	readonly events: EventEmitter<StudioEvents>;
	readonly process: StudioCliProcess & {
		kill: ReturnType<typeof vi.fn<() => void>>;
		killOnLockRelease: ReturnType<typeof vi.fn<(graceCapMs: number) => void>>;
	};
}

export interface LineClient {
	readonly closed: ReturnType<typeof vi.fn<() => void>>;
	readonly received: Array<JSONValue>;
	readonly send: (message: StudioHostClientMessage) => void;
}

interface StudioEvents {
	error: [Error];
	exit: [];
	studioExit: [];
}

type HelloMessage = Extract<StudioHostClientMessage, { type: "hello" }>;

export async function settleAsync(rounds = 5): Promise<void> {
	for (let index = 0; index < rounds; index++) {
		await new Promise((resolve) => {
			setImmediate(resolve);
		});
	}
}

export function lineClient(socket: Duplex): LineClient {
	const received: Array<JSONValue> = [];
	const closed = vi.fn<() => void>();
	let buffered = "";
	socket.setEncoding("utf8");
	socket.on("data", (chunk: string) => {
		buffered += chunk;
		const lines = buffered.split("\n");
		buffered = lines.pop() ?? "";
		for (const line of lines) {
			received.push(JSON.parse(line));
		}
	});
	socket.on("end", () => {
		socket.end();
	});
	socket.once("close", closed);
	return {
		closed,
		received,
		send: (message) => {
			socket.write(`${JSON.stringify(message)}\n`);
		},
	};
}

export function helloMessage(
	hello: Partial<HelloMessage> & Pick<HelloMessage, "token" | "version">,
): HelloMessage {
	return { protocol: STUDIO_HOST_PROTOCOL, type: "hello", ...hello };
}

export function launchMessage(): LaunchMessage {
	return {
		headed: false,
		hidden: true,
		place: Buffer.from("place-bytes").toString("base64"),
		placeExtension: ".rbxl",
		runScript: "print('run')",
		runScriptLabel: CLIENT_SCRIPT,
		type: "launch",
	};
}

export function fakeHostDependencies(overrides: Partial<StudioHostDependencies> = {}): ReturnType<
	typeof createMemoryFileSystem
> & {
	dependencies: StudioHostDependencies;
	launches: Array<StudioCliLaunchRequest>;
	studio: FakeStudio;
} {
	const memory = createMemoryFileSystem({ [path.join(HOST_LOGS, ".keep")]: "" });
	const studio = fakeStudio();
	const launches: Array<StudioCliLaunchRequest> = [];
	const dependencies = {
		...signInFakes(),
		childProcess: fromAny<ChildProcessRunner, unknown>({}),
		discoverStudioPath: () => "C:/Roblox/RobloxStudioBeta.exe",
		environment: {},
		fileSystem: memory.fileSystem,
		installPluginAsync: vi
			.fn<StudioHostDependencies["installPluginAsync"]>()
			.mockResolvedValue({ key: "g2-key", manualPlugins: ["Old.rbxm"] }),
		launch: (request) => {
			launches.push(request);
			return studio.process;
		},
		now: () => 0,
		randomId: () => "run-1",
		stateDirectory: STATE_DIRECTORY,
		studioLogDirectory: HOST_LOGS,
		writeLine: vi.fn<StudioHostDependencies["writeLine"]>(),
		...overrides,
	} satisfies StudioHostDependencies;
	return { ...memory, dependencies, launches, studio };
}

function signInFakes(): Pick<StudioHostDependencies, "acquireSignInGateAsync" | "sleepAsync"> {
	return {
		acquireSignInGateAsync: vi
			.fn<StudioHostDependencies["acquireSignInGateAsync"]>()
			.mockResolvedValue(vi.fn<() => void>()),
		sleepAsync: vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(),
	};
}

function fakeStudio(): FakeStudio {
	const events = new EventEmitter<StudioEvents>();
	return {
		events,
		process: {
			kill: vi.fn<() => void>(),
			killOnLockRelease: vi.fn<(graceCapMs: number) => void>(),
			onError: (listener) => {
				events.on("error", listener);
			},
			onExit: (listener) => {
				events.on("exit", listener);
			},
			onStudioExit: (listener) => {
				events.on("studioExit", listener);
			},
		},
	};
}
