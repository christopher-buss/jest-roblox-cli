import type { ChildProcess } from "node:child_process";
import process from "node:process";
import type { WebSocketServer } from "ws";

import { isHiddenDesktopPlatform } from "../../../../config/workspace/workspace-run-options.ts";
import { launchOnHiddenDesktop } from "../../hidden/hidden-desktop.ts";
import { findAppBundle, launchHiddenOnMacos } from "../../hidden/macos-hidden.ts";
import { clearStaleLock, watchLockRelease } from "../../lock.ts";
import { closePluginServer } from "../../plugin/plugin-connections.ts";
import type { StudioCliLaunchRequest, StudioCliProcess } from "../cli-types.ts";
import { killPosixStudio, killWindowsStudio } from "./process-tree.ts";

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

export function hardTeardown(
	child: StudioCliProcess | undefined,
	server: WebSocketServer,
): Promise<void> | void {
	// Never call after `startGracefulTeardown`: the watch then owns the kill and
	// the close.
	const cleanup = child?.kill();
	closePluginServer(server);
	return cleanup;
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

export function terminateDirectStudio(
	child: ChildProcess,
	{
		childProcess,
		environment,
		platform,
		studioPath,
		writeLine,
	}: Pick<
		StudioCliLaunchRequest,
		"childProcess" | "environment" | "platform" | "studioPath" | "writeLine"
	>,
): void {
	const { pid } = child;
	if (pid === undefined) {
		return;
	}

	const isRunning = child.exitCode === null && child.signalCode === null;
	if (platform === "win32") {
		if (isRunning) {
			killWindowsStudio(childProcess, { environment, pid, studioPath, writeLine });
		}
	} else {
		killPosixStudio({
			childProcess,
			hasOwnGroup: true,
			isDirectChildRunning: isRunning,
			pid,
			studioPath,
		});
	}

	child.unref();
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
	const { childProcess, fileSystem, platform, studioPath } = request;
	const lockFile = clearStaleLock(fileSystem, request.placeFile);

	const child = childProcess.spawn(studioPath, request.args, {
		detached: platform !== "win32",
		env: request.environment,
		stdio: "ignore",
		windowsHide: !request.headed,
	});

	let isTerminationRequested = false;
	function terminate(): void {
		if (isTerminationRequested) {
			return;
		}

		isTerminationRequested = true;
		terminateDirectStudio(child, request);
	}

	return {
		kill: terminate,
		killOnLockRelease: (graceCapMs) => {
			watchLockRelease({
				fileSystem,
				graceCapMs,
				lockFile,
				terminate,
			});
		},
		...childEvents(child),
	};
}
