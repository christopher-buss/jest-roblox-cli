import * as os from "node:os";
import * as path from "node:path";

import type { FileSystem } from "../../../../file-system/file-system.ts";
import { configuredStudioHome } from "../../discovery.ts";

const STUDIO_LOG_NAME_PATTERN = /_Studio_.*_last\.log$/u;
const COMMAND_LINE_PATTERN = /^Command line:\r?\n[^\n]*\n/mu;
const UPDATE_EXIT_LINE = "About to exit application due to update.";
const LATEST_VERSION_PATTERN =
	/interruptWithApplicationUpdateIfAvailable\b.*?Latest version (\S+)/u;
const LOGIN_SUCCESS_STEP = "login [end][success]";
const BOOT_STEP_PATTERN =
	/(?<=\[FLog::StudioKeyEvents\] )[^\r\n]+|Setting StudioGameStateType to \w+/gu;

export interface StudioLogSearch {
	readonly directory: string | undefined;
	readonly launchedAtMs: number;
	readonly read?: Set<string> | undefined;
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

export function listStudioLogs(
	fileSystem: FileSystem,
	directory: string | undefined,
): Array<string> {
	if (directory === undefined) {
		return [];
	}

	let names: Array<string>;
	try {
		names = fileSystem.readdirSync(directory);
	} catch {
		return [];
	}

	return names
		.filter((name) => STUDIO_LOG_NAME_PATTERN.test(name))
		.map((name) => path.join(directory, name));
}

export function findStudioLog(
	fileSystem: FileSystem,
	search: StudioLogSearch,
): StudioLog | undefined {
	const read = search.read ?? new Set<string>();
	const candidates = unreadLogsSince(fileSystem, { ...search, read });
	for (const logPath of candidates) {
		const text = readLogText(fileSystem, logPath);
		if (text === undefined) {
			continue;
		}

		const isOwn = text.includes(search.runScriptFile);
		if (isOwn || COMMAND_LINE_PATTERN.test(text)) {
			read.add(logPath);
		}

		if (isOwn) {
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

export function readLoggedInBootStep(log: StudioLog): string | undefined {
	if (!log.text.includes(LOGIN_SUCCESS_STEP)) {
		return undefined;
	}

	let step = LOGIN_SUCCESS_STEP;
	for (const [later] of log.text.matchAll(BOOT_STEP_PATTERN)) {
		step = later;
	}

	return step;
}

function statLog(
	fileSystem: FileSystem,
	logPath: string,
): undefined | { mtimeMs: number; path: string } {
	try {
		const stat = fileSystem.statSync(logPath, { throwIfNoEntry: false });
		return stat === undefined ? undefined : { mtimeMs: stat.mtimeMs, path: logPath };
	} catch {
		return undefined;
	}
}

function unreadLogsSince(
	fileSystem: FileSystem,
	{ directory, launchedAtMs, read }: StudioLogSearch & { read: ReadonlySet<string> },
): Array<string> {
	return listStudioLogs(fileSystem, directory)
		.filter((logPath) => !read.has(logPath))
		.map((logPath) => statLog(fileSystem, logPath))
		.filter((log): log is { mtimeMs: number; path: string } => {
			return log !== undefined && log.mtimeMs >= launchedAtMs;
		})
		.sort((a, b) => b.mtimeMs - a.mtimeMs)
		.map((log) => log.path);
}

function readLogText(fileSystem: FileSystem, logPath: string): string | undefined {
	try {
		return fileSystem.readFileSync(logPath, "utf-8");
	} catch {
		return undefined;
	}
}
