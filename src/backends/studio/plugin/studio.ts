import { type } from "arktype";
import type buffer from "node:buffer";
import { randomUUID } from "node:crypto";
import process from "node:process";
import type { WebSocket, WebSocketServer } from "ws";

import { NOOP_RUN_PROGRESS } from "../../../progress/run-progress.ts";
import { describeProjectCount } from "../../../progress/stages.ts";
import {
	DEFAULT_STUDIO_PORT,
	resultsFrameSchema,
	RUN_TESTS_ACTION,
	STUDIO_FRAME,
	STUDIO_PORT_ATTRIBUTE,
	STUDIO_PROTOCOL_VERSION,
	versionMismatchFrameSchema,
} from "../../../protocol/backends/studio.ts";
import { decodeEnvelope } from "../../envelope.ts";
import type { BackendOf, BackendResult } from "../../interface.ts";
import { resolveBootTimeout } from "../boot-timeout.ts";
import {
	closePluginServer,
	describePluginMismatch,
	PluginConnectionPool,
} from "./plugin-connections.ts";
import {
	buildRunPayload,
	readPluginEntries,
	resolveVmHostCount,
	type RunPayload,
	type RunPayloadRequest,
	type StudioDispatch,
} from "./plugin-payload.ts";
import { type RunLimits, startRunDeadlines } from "./plugin-run-deadlines.ts";
import type { WebSocketServerFactory } from "./web-socket-server-factory.ts";
import { nodeWebSocketServerFactory } from "./web-socket-server-factory.ts";

interface StudioOptions {
	bootTimeout?: number | undefined;
	port: number;
	webSocketServerFactory?: undefined | WebSocketServerFactory;
}

const pluginMessageSchema = resultsFrameSchema
	.merge({ protocolVersion: `number == ${STUDIO_PROTOCOL_VERSION}` })
	.or(versionMismatchFrameSchema);

type PluginMessage = typeof pluginMessageSchema.infer;
type RunTestsMessage = RunPayload & {
	action: typeof RUN_TESTS_ACTION;
	protocolVersion: typeof STUDIO_PROTOCOL_VERSION;
	requestId: string;
};

interface PluginMessageWait extends RunLimits {
	reject: (err: Error) => void;
	requestId: string;
	requestMessage: RunTestsMessage;
	resolve: (message: PluginMessage) => void;
	socket: WebSocket;
	wss: WebSocketServer;
}

interface PluginSocketAttachment {
	reject: (err: Error) => void;
	requestId: string;
	requestMessage: RunTestsMessage;
	resolve: (message: PluginMessage) => void;
	settle: () => void;
	socket: WebSocket;
}

export class StudioBackend implements BackendOf<"studio", StudioDispatch> {
	private readonly bootTimeout: number;
	private readonly port: number;
	private readonly webSocketServerFactory: WebSocketServerFactory;

	private pool: PluginConnectionPool | undefined;
	private wss: undefined | WebSocketServer;

	public readonly kind = "studio" as const;

	constructor(options: StudioOptions) {
		this.bootTimeout = options.bootTimeout ?? resolveBootTimeout(process.env);
		this.port = options.port;
		this.webSocketServerFactory = options.webSocketServerFactory ?? nodeWebSocketServerFactory;
	}

	public closeAsync(): void {
		const server = this.wss;
		// Abort first: closing the server leaves the pool's connect timer live.
		this.pool?.abortSelection();
		this.pool = undefined;
		this.wss = undefined;
		if (server === undefined) {
			return;
		}

		closePluginServer(server);
	}

	public async runTestsAsync(options: StudioDispatch): Promise<BackendResult> {
		this.wss ??= this.webSocketServerFactory({ port: this.port });

		const progress = options.progress ?? NOOP_RUN_PROGRESS;
		const done = progress.begin("tests", describeProjectCount(options.jobs.length));
		const result = await this.executeViaPluginAsync(this.wss, options);
		done();
		result.timing.slots = resolveVmHostCount(options.vmParallel, options.jobs.length) ?? 1;
		return result;
	}

	private async executeViaPluginAsync(
		wss: WebSocketServer,
		{ bail, jobs, runSettings: { timeout }, vmParallel, workspace }: StudioDispatch,
	): Promise<BackendResult> {
		const requestId = randomUUID();
		const requestMessage = buildRunTestsMessage({
			bail,
			jobs,
			requestId,
			runBudgetMs: timeout,
			runtimeStubs: true,
			vmParallel,
			workspace,
		});

		const executionStart = Date.now();
		const message = await this.waitForResultAsync({
			requestId,
			requestMessage,
			timeout,
			wss,
		});

		if (message.type === STUDIO_FRAME.versionMismatch) {
			throw new Error(
				`Studio plugin protocol version mismatch: plugin reported v${message.actualVersion.toString()}, CLI expected v${message.expectedVersion.toString()}. ` +
					"Update the jest-roblox Studio plugin to match this CLI version.",
			);
		}

		return {
			...readResults(message, jobs.length),
			timing: { executionMs: Date.now() - executionStart },
		};
	}

	private async selectSocketAsync(
		wss: WebSocketServer,
		connectTimeoutMs: number,
	): Promise<WebSocket> {
		// Before any await, so a plugin connecting this tick is recorded.
		this.pool ??= new PluginConnectionPool(wss);
		const selection = await this.pool.selectAsync({
			connectTimeoutMs,
			expectedVersion: STUDIO_PROTOCOL_VERSION,
		});

		if (selection.kind === "selected") {
			return selection.socket;
		}

		if (selection.kind === "incompatible") {
			throw new Error(describePluginMismatch(selection.candidates, STUDIO_PROTOCOL_VERSION));
		}

		throw new Error(
			`Timed out waiting for Studio plugin connection on port ${this.port.toString()}. The plugin dials port ${DEFAULT_STUDIO_PORT.toString()} unless ReplicatedStorage sets the ${STUDIO_PORT_ATTRIBUTE} attribute to this port.`,
		);
	}

	private async waitForResultAsync({
		requestId,
		requestMessage,
		timeout,
		wss,
	}: {
		readonly requestId: string;
		readonly requestMessage: RunTestsMessage;
		readonly timeout: number;
		readonly wss: WebSocketServer;
	}): Promise<PluginMessage> {
		return new Promise((resolve, reject) => {
			wss.on("error", reject);

			this.selectSocketAsync(wss, timeout)
				.then((socket) => {
					awaitPluginMessage({
						bootTimeout: this.bootTimeout,
						reject,
						requestId,
						requestMessage,
						resolve,
						socket,
						timeout,
						wss,
					});
				})
				.catch(reject);
		});
	}
}

function buildRunTestsMessage({
	requestId,
	...request
}: RunPayloadRequest & { requestId: string }): RunTestsMessage {
	return {
		action: RUN_TESTS_ACTION,
		protocolVersion: STUDIO_PROTOCOL_VERSION,
		requestId,
		...buildRunPayload(request),
	};
}

function readResults(
	message: Extract<PluginMessage, { type: "results" }>,
	jobCount: number,
): Pick<BackendResult, "bailed" | "rawResults"> {
	return readPluginEntries(decodeEnvelope(message.jestOutput), {
		backendName: "Studio backend",
		gameOutput: message.gameOutput,
		jobCount,
	});
}

function attachPluginSocket({
	reject,
	requestId,
	requestMessage,
	resolve,
	settle,
	socket,
}: PluginSocketAttachment): void {
	socket.send(JSON.stringify(requestMessage));

	socket.on("message", (data: buffer.Buffer) => {
		const raw = JSON.parse(data.toString());
		const message = pluginMessageSchema(raw);

		if (message instanceof type.errors) {
			settle();
			reject(new Error(`Invalid plugin message: ${message.summary}`));
			return;
		}

		if (message.requestId === requestId) {
			settle();
			resolve(message);
		}
	});

	socket.on("close", () => {
		settle();
		reject(new Error("Studio plugin disconnected before sending results"));
	});

	socket.on("error", (err) => {
		settle();
		reject(err);
	});
}

function awaitPluginMessage({
	reject,
	requestId,
	requestMessage,
	resolve,
	socket,
	wss,
	...limits
}: PluginMessageWait): void {
	const settle = startRunDeadlines({ ...limits, onExpired: reject, requestId, wss });
	attachPluginSocket({ reject, requestId, requestMessage, resolve, settle, socket });
}
