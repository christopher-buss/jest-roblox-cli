import type { ChildProcess } from "node:child_process";
import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { terminateDirectStudio } from "../studio/cli/process/process.ts";

export interface HeadlessStudioRequest {
	readonly childProcess: ChildProcessRunner;
	readonly environment: NodeJS.ProcessEnv;
	readonly fileSystem: FileSystem;
	readonly placeFile: string;
	readonly platform: NodeJS.Platform;
	readonly stem: string;
	readonly studioPath: string;
	readonly workDirectory: string;
}

export interface HeadlessStudio {
	readonly ended: Promise<void>;
	readonly fileName: string;
	kill(): void;
	readonly logPath: string;
	readonly placeCopy: string;
	stopReason(): string | undefined;
}

export function studioMcpPath(studioPath: string, platform: NodeJS.Platform): string {
	return path.join(
		path.dirname(studioPath),
		platform === "win32" ? "StudioMCP.exe" : "StudioMCP",
	);
}

export function studioError(
	studio: Pick<HeadlessStudio, "fileName" | "logPath">,
	failure: string,
): Error {
	return new Error(
		`Headless Studio for ${studio.fileName} ${failure} See the Studio log: ${studio.logPath}`,
	);
}

export function launchHeadlessStudio({
	childProcess,
	environment,
	fileSystem,
	placeFile,
	platform,
	stem,
	studioPath,
	workDirectory,
}: HeadlessStudioRequest): HeadlessStudio {
	const fileName = `${stem}${path.extname(placeFile)}`;
	const placeCopy = path.join(workDirectory, fileName);
	const logPath = path.join(workDirectory, `${stem}.log`);
	fileSystem.mkdirSync(workDirectory, { recursive: true });
	fileSystem.copyFileSync(placeFile, placeCopy);
	const log = fileSystem.openSync(logPath, "w");
	try {
		const child = childProcess.spawn(studioPath, ["-localPlaceFile", placeCopy, "--headless"], {
			detached: platform !== "win32",
			env: environment,
			stdio: ["ignore", log, log],
			windowsHide: true,
		});
		return {
			fileName,
			logPath,
			placeCopy,
			...watchStudio(child, () => {
				terminateDirectStudio(child, { childProcess, environment, platform, studioPath });
			}),
		};
	} finally {
		fileSystem.closeSync(log);
	}
}

function describeExit(code: null | number, signal: NodeJS.Signals | null): string {
	return code === null ? `signal ${String(signal)}` : `code ${String(code)}`;
}

function watchStudio(
	child: ChildProcess,
	terminate: () => void,
): Pick<HeadlessStudio, "ended" | "kill" | "stopReason"> {
	let stopReason: string | undefined;
	let isKillRequested = false;
	const ended = new Promise<void>((resolve) => {
		child.on("error", (error) => {
			stopReason ??= `failed to start: ${error.message}`;
			resolve();
		});
		child.on("close", (code, signal) => {
			stopReason ??= `exited with ${describeExit(code, signal)}`;
			resolve();
		});
	});
	return {
		ended,
		kill: () => {
			if (isKillRequested) {
				return;
			}

			isKillRequested = true;
			terminate();
		},
		stopReason: () => stopReason,
	};
}
