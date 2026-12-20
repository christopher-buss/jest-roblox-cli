import * as path from "node:path";

import type { ChildProcessRunner } from "../../utils/child-process.ts";
import type { FileSystem } from "../../utils/file-system.ts";

export interface HeadlessStudioRequest {
	readonly childProcess: ChildProcessRunner;
	readonly fileSystem: FileSystem;
	readonly placeFile: string;
	readonly stem: string;
	readonly studioPath: string;
	readonly workDirectory: string;
}

export interface HeadlessStudio {
	readonly fileName: string;
	readonly logPath: string;
	startError(): Error | undefined;
}

export function studioMcpPath(studioPath: string, platform: NodeJS.Platform): string {
	return path.join(
		path.dirname(studioPath),
		platform === "win32" ? "StudioMCP.exe" : "StudioMCP",
	);
}

export function launchHeadlessStudio({
	childProcess,
	fileSystem,
	placeFile,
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
			stdio: ["ignore", log, log],
			windowsHide: true,
		});
		let spawnError: Error | undefined;
		child.on("error", (error) => {
			spawnError = error;
		});
		return { fileName, logPath, startError: () => spawnError };
	} finally {
		fileSystem.closeSync(log);
	}
}
