import * as os from "node:os";
import * as path from "node:path";

import type { FileSystem } from "../../../utils/file-system.ts";
import { configuredStudioHome } from "../discovery.ts";

const STUDIO_LOG_NAME_PATTERN = /_Studio_.*_last\.log$/u;
const UPDATE_EXIT_LINE = "About to exit application due to update.";
const LATEST_VERSION_PATTERN =
	/interruptWithApplicationUpdateIfAvailable\b.*?Latest version (\S+)/u;

export interface StudioLogSearch {
	readonly directory: string | undefined;
	readonly launchedAtMs: number;
	readonly runScriptFile: string;
}

export interface StudioLog {
	readonly path: string;
	readonly text: string;
}

export function studioLogDirectory({
	environment,
	homeDirectory = os.homedir(),
	platform,
}: {
	readonly environment: NodeJS.ProcessEnv;
	readonly homeDirectory?: string | undefined;
	readonly platform: NodeJS.Platform;
}): string | undefined {
	if (platform === "win32") {
		const localAppData = environment["LOCALAPPDATA"];
		return localAppData === undefined || localAppData === ""
			? undefined
			: path.join(localAppData, "Roblox", "logs");
	}

	if (platform === "darwin") {
		const home = configuredStudioHome({ environment, platform }) ?? homeDirectory;
		return path.posix.join(home, "Library", "Logs", "Roblox");
	}

	return undefined;
}

export function findStudioLog(
	fileSystem: FileSystem,
	search: StudioLogSearch,
): StudioLog | undefined {
	const { directory } = search;
	if (directory === undefined) {
		return undefined;
	}

	let names: Array<string>;
	try {
		names = fileSystem.readdirSync(directory);
	} catch {
		return undefined;
	}

	const recent = names
		.filter((name) => STUDIO_LOG_NAME_PATTERN.test(name))
		.map((name) => statLog(fileSystem, path.join(directory, name)))
		.filter((log): log is { mtimeMs: number; path: string } => {
			return log !== undefined && log.mtimeMs >= search.launchedAtMs;
		})
		.sort((a, b) => b.mtimeMs - a.mtimeMs);
	for (const { path: logPath } of recent) {
		const text = readLogText(fileSystem, logPath);
		if (text?.includes(search.runScriptFile) === true) {
			return { path: logPath, text };
		}
	}

	return undefined;
}

export function readUpdateExit(log: StudioLog): undefined | { version: string | undefined } {
	if (!log.text.includes(UPDATE_EXIT_LINE)) {
		return undefined;
	}

	return { version: LATEST_VERSION_PATTERN.exec(log.text)?.[1] };
}

function statLog(
	fileSystem: FileSystem,
	logPath: string,
): undefined | { mtimeMs: number; path: string } {
	const stat = fileSystem.statSync(logPath, { throwIfNoEntry: false });
	return stat === undefined ? undefined : { mtimeMs: stat.mtimeMs, path: logPath };
}

function readLogText(fileSystem: FileSystem, logPath: string): string | undefined {
	try {
		return fileSystem.readFileSync(logPath, "utf-8");
	} catch {
		return undefined;
	}
}
