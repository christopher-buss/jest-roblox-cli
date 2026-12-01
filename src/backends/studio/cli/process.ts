import type { ChildProcess } from "node:child_process";
import process from "node:process";
import type { WebSocketServer } from "ws";

import { isHiddenDesktopPlatform } from "../../../config/workspace-run-options.ts";
import { launchOnHiddenDesktop } from "../../hidden-desktop.ts";
import { findAppBundle, launchHiddenOnMacos } from "../../macos-hidden.ts";
import { closePluginServer } from "../../plugin-connections.ts";
import { clearStaleLock, watchLockRelease } from "../lock.ts";
import type { StudioCliLaunchRequest, StudioCliProcess } from "./cli-types.ts";

const SIGTERM_GRACE_MS = 5000;

const UNBUNDLED_WARNING =
	"Warning: Studio is not inside an .app bundle, so it cannot launch hidden.\n";

export function resolveHiddenDesktop({
	headed = false,
	hiddenDesktop,
	platform,
}: {
	readonly headed?: boolean | undefined;
	readonly hiddenDesktop?: boolean | undefined;
	readonly platform: NodeJS.Platform;
}): boolean {
	if (headed || hiddenDesktop === false) {
		return false;
	}

	if (isHiddenDesktopPlatform(platform)) {
		return true;
	}

	if (hiddenDesktop === true) {
		process.stderr.write("Warning: hiddenDesktop is Windows and macOS only; ignoring it.\n");
	}

	return false;
}

export function hardTeardown(child: StudioCliProcess | undefined, server: WebSocketServer): void {
	// Never call after `startGracefulTeardown`: the watch then owns the kill and
	// the close.
	child?.kill();
	closePluginServer(server);
}

export function startGracefulTeardown({
	child,
	graceCapMs,
	server,
}: {
	readonly child: StudioCliProcess;
	readonly graceCapMs: number;
	readonly server: WebSocketServer;
}): void {
	closePluginServer(server);
	child.killOnLockRelease(graceCapMs);
}

export function launchStudioProcess(request: StudioCliLaunchRequest): StudioCliProcess {
	if (!request.hiddenDesktop) {
		return spawnStudio(request);
	}

	if (request.platform === "win32") {
		return launchOnHiddenDesktop(request);
	}

	const bundle = findAppBundle(request.studioPath);
	if (bundle === undefined) {
		process.stderr.write(UNBUNDLED_WARNING);
		return spawnStudio(request);
	}

	return launchHiddenOnMacos(request, bundle);
}

function terminateStudio(child: ChildProcess): void {
	const escalation = setTimeout(() => {
		child.kill("SIGKILL");
		child.unref();
	}, SIGTERM_GRACE_MS);
	escalation.unref();
	child.once("exit", () => {
		clearTimeout(escalation);
	});
	child.kill("SIGTERM");
}

function childEvents(child: ChildProcess): Pick<StudioCliProcess, "onError" | "onExit"> {
	return {
		onError: (listener) => {
			child.on("error", listener);
		},
		onExit: (listener) => {
			child.on("exit", () => {
				listener();
			});
		},
	};
}

function spawnStudio(request: StudioCliLaunchRequest): StudioCliProcess {
	const { childProcess, fileSystem } = request;
	const lockFile = clearStaleLock(fileSystem, request.placeFile);

	const child = childProcess.spawn(request.studioPath, request.args, {
		stdio: "ignore",
		windowsHide: !request.headed,
	});

	return {
		kill: () => {
			terminateStudio(child);
		},
		killOnLockRelease: (graceCapMs) => {
			watchLockRelease({
				fileSystem,
				graceCapMs,
				lockFile,
				terminate: () => {
					terminateStudio(child);
				},
			});
		},
		...childEvents(child),
	};
}
