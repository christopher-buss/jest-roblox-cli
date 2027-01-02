import type { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Duplex } from "node:stream";

import { errorMessage } from "../errors/error-message.ts";
import type { HostRun, StudioHostDependencies } from "./launch.ts";
import { prepareHostRunAsync, signInOnHostAsync, startHostRun } from "./launch.ts";
import type { LaunchMessage, StudioHostClientMessage, StudioHostMessage } from "./messages.ts";
import { STUDIO_HOST_PROTOCOL } from "./messages.ts";
import type { HostSideChannel } from "./protocol.ts";
import { hostChannel } from "./protocol.ts";

const POLL_INTERVAL_MS = 1000;
const MAX_GRACE_MS = 60_000;
const HELLO_TIMEOUT_MS = 10_000;

export interface StudioHostConnectionOptions {
	readonly dependencies: StudioHostDependencies;
	readonly openWork: Set<Promise<void>>;
	readonly token: string;
	readonly version: string;
}

interface Connection {
	readonly channel: HostSideChannel;
	readonly options: StudioHostConnectionOptions;
	run: HostRun | undefined;
	stage: "hello" | "launch" | "prepare" | "preparing" | "running" | "signing-in";
}

export function serveStudioHostConnection(
	socket: Duplex,
	options: StudioHostConnectionOptions,
): void {
	const connection: Connection = {
		channel: hostChannel(socket),
		options,
		run: undefined,
		stage: "hello",
	};
	connection.channel.onMessage((message) => {
		route(connection, message);
	});
	const helloTimer = setTimeout(() => {
		if (connection.stage === "hello") {
			fail(connection.channel, "studio-host: the run sent no hello within 10 seconds.");
		}
	}, HELLO_TIMEOUT_MS);
	connection.channel.onClose(() => {
		clearTimeout(helloTimer);
	});
}

function fail(channel: HostSideChannel, message: string): void {
	channel.send({ message, type: "error" });
	channel.close();
}

function trackWork({ options: { openWork } }: Connection, work: Promise<void>): void {
	openWork.add(work);
	void work.then(() => openWork.delete(work));
}

function digest(text: string): Buffer {
	return createHash("sha256").update(text).digest();
}

function greet(
	connection: Connection,
	message: Extract<StudioHostClientMessage, { type: "hello" }>,
): void {
	const { channel, options } = connection;
	if (!timingSafeEqual(digest(options.token), digest(message.token))) {
		fail(channel, "studio-host: the token does not match the host's token file.");
	} else if (message.protocol === STUDIO_HOST_PROTOCOL) {
		connection.stage = "prepare";
		channel.markGreeted();
		channel.send({ type: "ready" });
	} else {
		fail(
			channel,
			`studio-host: the host runs jest-roblox ${options.version} (host protocol ${STUDIO_HOST_PROTOCOL}) and this run uses ${message.version} (host protocol ${message.protocol}). Run the same version on both.`,
		);
	}
}

async function prepareAsync(connection: Connection): Promise<void> {
	connection.stage = "preparing";
	try {
		connection.channel.send(await prepareHostRunAsync(connection.options.dependencies));
		connection.stage = "launch";
	} catch (err) {
		fail(connection.channel, errorMessage(err));
	}
}

async function signInAsync(connection: Connection): Promise<void> {
	const { channel } = connection;
	connection.stage = "signing-in";
	const controller = new AbortController();
	channel.onClose(() => {
		controller.abort();
	});
	try {
		await signInOnHostAsync(connection.options.dependencies, {
			onEvent: (event) => {
				channel.send(event);
			},
			signal: controller.signal,
		});
		channel.close();
	} catch (err) {
		fail(channel, errorMessage(err));
	}
}

function relay(channel: HostSideChannel, run: HostRun): void {
	for (const message of run.poll()) {
		channel.send(message);
	}
}

function reportStudioExit(channel: HostSideChannel, run: HostRun): void {
	relay(channel, run);
	channel.send({ type: "studio-exit" });
}

function trackRun(connection: Connection, run: HostRun): () => void {
	const ended = Promise.withResolvers<void>();
	trackWork(connection, ended.promise);
	connection.channel.onClose(() => {
		if (connection.run !== undefined) {
			void Promise.resolve(run.process.kill()).then(ended.resolve);
		}
	});
	return ended.resolve;
}

function watch(connection: Connection, run: HostRun): void {
	const { channel } = connection;
	const endWork = trackRun(connection, run);
	const timer = setInterval(() => {
		relay(channel, run);
	}, POLL_INTERVAL_MS);
	function finish(lastMessages: ReadonlyArray<StudioHostMessage>): void {
		if (connection.run === undefined) {
			return;
		}

		connection.run = undefined;
		endWork();
		clearInterval(timer);
		relay(channel, run);
		run.remove();
		for (const message of lastMessages) {
			channel.send(message);
		}

		channel.close();
	}

	run.process.onError((error) => {
		finish([{ message: error.message, type: "error" }, { type: "exit" }]);
	});
	run.process.onStudioExit?.(() => {
		reportStudioExit(channel, run);
	});
	run.process.onExit(() => {
		finish([{ type: "exit" }]);
	});
}

function launch(connection: Connection, message: LaunchMessage): void {
	const run = startHostRun(connection.options.dependencies, message);
	if (run instanceof Error) {
		fail(connection.channel, run.message);
		return;
	}

	connection.run = run;
	connection.stage = "running";
	watch(connection, run);
	connection.channel.send({ type: "started" });
}

function control(run: HostRun, message: StudioHostClientMessage): boolean {
	if (message.type === "kill") {
		void run.process.kill();
		return true;
	}

	if (message.type === "release") {
		run.process.killOnLockRelease(Math.min(message.graceCapMs, MAX_GRACE_MS));
		return true;
	}

	return false;
}

function route(connection: Connection, message: StudioHostClientMessage): void {
	const { stage } = connection;
	if (stage === "hello" && message.type === "hello") {
		greet(connection, message);
	} else if (stage === "prepare" && message.type === "prepare") {
		void prepareAsync(connection);
	} else if (stage === "prepare" && message.type === "sign-in") {
		trackWork(connection, signInAsync(connection));
	} else if (stage === "launch" && message.type === "launch") {
		launch(connection, message);
	} else if (connection.run === undefined || !control(connection.run, message)) {
		fail(connection.channel, `studio-host: unexpected ${message.type} message.`);
	}
}
