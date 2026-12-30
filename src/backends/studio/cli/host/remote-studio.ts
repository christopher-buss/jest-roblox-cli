import { EventEmitter } from "node:events";
import * as path from "node:path";
import type { Except } from "type-fest";

import type { FileSystem } from "../../../../file-system/file-system.ts";
import type { StudioHostMessage } from "../../../../studio-host/messages.ts";
import type { ClientSideChannel } from "../../../../studio-host/protocol.ts";
import { isSignInEvent } from "../../../../studio-host/protocol.ts";
import type { SignInEvent } from "../../../../studio-sign-in/sign-in.ts";
import type { StudioCliProcess } from "../cli-types.ts";

const CLOSED_MESSAGE = "studio-host closed the connection before Studio exited.";

export interface RemoteStudioOptions {
	readonly channel: ClientSideChannel;
	readonly closeTimeoutMs: number;
	readonly fileSystem: FileSystem;
	readonly logDirectory: string;
	readonly outputFile: string;
}

interface HostProcessEvents {
	exit: [];
	failure: [Error];
	studioExit: [];
}

export function dropWhenSilent(channel: ClientSideChannel, waitMs: number): void {
	const timer = setTimeout(() => {
		channel.destroy();
	}, waitMs);
	channel.onClose(() => {
		clearTimeout(timer);
	});
}

export function remoteStudioProcess({
	channel,
	closeTimeoutMs,
	...files
}: RemoteStudioOptions): StudioCliProcess {
	const events = new EventEmitter<HostProcessEvents>();
	const readLaunchStep = trackLaunchStep(channel);
	let hasExited = false;
	events.once("exit", () => {
		hasExited = true;
	});
	channel.onMessage((message) => {
		if (!isSignInEvent(message)) {
			mirror(message, { ...files, events });
		}
	});
	channel.onClose(() => {
		if (hasExited) {
			return;
		}

		events.emit("failure", new Error(CLOSED_MESSAGE));
		events.emit("exit");
	});
	return {
		...hostControls({ channel, closeTimeoutMs }, events),
		launchStep: readLaunchStep,
		studioLogDirectory: files.logDirectory,
	};
}

function trackLaunchStep(channel: ClientSideChannel): () => string {
	const sentAtMs = Date.now();
	let taken = "studio-host has not taken the launch";
	let hostStep = "";
	channel.onMessage((message) => {
		if (message.type !== "started") {
			return;
		}

		if (message.step === undefined) {
			const elapsedMs = Date.now() - sentAtMs;
			taken = `studio-host took the launch after ${elapsedMs.toString()}ms`;
		} else {
			hostStep = `; ${message.step}`;
		}
	});
	return () => `${taken}${hostStep}`;
}

function mirror(
	message: Exclude<StudioHostMessage, SignInEvent>,
	{
		events,
		fileSystem,
		logDirectory,
		outputFile,
	}: Except<RemoteStudioOptions, "channel" | "closeTimeoutMs"> & {
		readonly events: EventEmitter<HostProcessEvents>;
	},
): void {
	switch (message.type) {
		case "error": {
			events.emit("failure", new Error(message.message));
			break;
		}
		case "exit": {
			events.emit("exit");
			break;
		}
		case "log": {
			const logFile = path.join(logDirectory, path.win32.basename(message.name));
			fileSystem.writeFileSync(logFile, message.text);
			break;
		}
		case "output": {
			fileSystem.writeFileSync(outputFile, message.data);
			break;
		}
		case "prepared":
		case "ready":
		case "started": {
			break;
		}
		case "studio-exit": {
			events.emit("studioExit");
			break;
		}
	}
}

function hostControls(
	{ channel, closeTimeoutMs }: Pick<RemoteStudioOptions, "channel" | "closeTimeoutMs">,
	events: EventEmitter<HostProcessEvents>,
): Except<StudioCliProcess, "studioLogDirectory"> {
	return {
		kill: () => {
			channel.send({ type: "kill" });
			dropWhenSilent(channel, closeTimeoutMs);
		},
		killOnLockRelease: (graceCapMs) => {
			channel.send({ graceCapMs, type: "release" });
			dropWhenSilent(channel, graceCapMs + closeTimeoutMs);
		},
		onError: (listener) => {
			events.on("failure", listener);
		},
		onExit: (listener) => {
			events.once("exit", listener);
		},
		onStudioExit: (listener) => {
			events.on("studioExit", listener);
		},
	};
}
