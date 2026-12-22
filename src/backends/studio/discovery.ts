import { type } from "arktype";
import * as os from "node:os";
import * as path from "node:path";
import process from "node:process";

import { absolutePathSchema } from "../../config/option-schemas.ts";
import type { Dirent, FileSystem } from "../../utils/file-system.ts";
import { nodeFileSystem } from "../../utils/file-system.ts";
import { normalizeWindowsPath } from "../../utils/normalize-windows-path.ts";

export interface StudioDiscoveryOptions {
	environment?: NodeJS.ProcessEnv | undefined;
	fileSystem?: FileSystem;
	override?: string | undefined;
	platform?: NodeJS.Platform | undefined;
}

const STUDIO_PATH_ENV = "JEST_ROBLOX_STUDIO_PATH";
const PLUGINS_DIRECTORY_ENV = "JEST_ROBLOX_PLUGINS_DIR";
const DISCOVERY_ENV = "JEST_ROBLOX_STUDIO_DISCOVERY";
const STUDIO_HOME_ENV = "JEST_ROBLOX_STUDIO_HOME";

const WINDOWS_STUDIO_EXECUTABLE = "RobloxStudioBeta.exe";
const MACOS_STUDIO_EXECUTABLES = [
	"/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio",
	"/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudioBeta",
];

const NOT_FOUND_HINT =
	"Install Roblox Studio, or set studioPath (config key, --studioPath, or " +
	"JEST_ROBLOX_STUDIO_PATH).";

export interface UserDirectoryOptions {
	environment?: NodeJS.ProcessEnv | undefined;
	homeDirectory?: string | undefined;
	platform?: NodeJS.Platform | undefined;
	pluginsDirectory?: string | undefined;
}

export interface UserDirectories {
	readonly plugins: string;
	readonly state: string;
}

export function configuredStudioPath(
	studioPath: string | undefined,
	environment: NodeJS.ProcessEnv = process.env,
): string | undefined {
	return studioPath ?? fromEnvironment(environment, STUDIO_PATH_ENV);
}

export function configuredStudioHome({
	environment,
	platform,
}: {
	readonly environment: NodeJS.ProcessEnv;
	readonly platform: NodeJS.Platform;
}): string | undefined {
	if (platform !== "darwin" && fromEnvironment(environment, STUDIO_HOME_ENV) !== undefined) {
		throw new Error(`${STUDIO_HOME_ENV} is supported on macOS only.`);
	}

	return absoluteFromEnvironment(environment, STUDIO_HOME_ENV);
}

export function isStudioDiscoveryOn(environment: NodeJS.ProcessEnv = process.env): boolean {
	const value = fromEnvironment(environment, DISCOVERY_ENV);
	if (value === undefined || value === "on") {
		return true;
	}

	if (value === "off") {
		return false;
	}

	throw new Error(`${DISCOVERY_ENV} must be "on" or "off"`);
}

export function discoverStudioPath({
	environment = process.env,
	fileSystem = nodeFileSystem,
	override,
	platform = process.platform,
}: StudioDiscoveryOptions = {}): string {
	if (override !== undefined) {
		const stat = fileSystem.statSync(override, { throwIfNoEntry: false });
		if (stat === undefined) {
			throw new Error(`Roblox Studio not found at studioPath override: ${override}`);
		}

		if (!stat.isFile()) {
			throw new Error(`studioPath override is not a file: ${override}`);
		}

		return normalizeWindowsPath(override);
	}

	if (!isStudioDiscoveryOn(environment)) {
		throw new Error(
			`Roblox Studio discovery is off (${DISCOVERY_ENV}=off). Unset ${DISCOVERY_ENV}, ` +
				"or set studioPath (config key, --studioPath, or JEST_ROBLOX_STUDIO_PATH).",
		);
	}

	if (platform === "win32") {
		return discoverWindows(fileSystem, environment);
	}

	if (platform === "darwin") {
		return discoverMacOs(fileSystem);
	}

	throw new Error(
		`studio-cli backend has no Studio auto-discovery for platform "${platform}". ` +
			"Set studioPath to point at your Roblox Studio executable.",
	);
}

export function discoverEnvironmentStudioPath(
	options: Required<Pick<StudioDiscoveryOptions, "environment" | "fileSystem" | "platform">>,
): string {
	return discoverStudioPath({
		...options,
		override: configuredStudioPath(undefined, options.environment),
	});
}

export function discoverUserDirectories({
	environment = process.env,
	homeDirectory = os.homedir(),
	platform = process.platform,
	pluginsDirectory,
}: UserDirectoryOptions = {}): undefined | UserDirectories {
	const studioHome = configuredStudioHome({ environment, platform });
	const configured =
		pluginsDirectory ?? absoluteFromEnvironment(environment, PLUGINS_DIRECTORY_ENV);
	const defaults = defaultUserDirectories({ environment, homeDirectory, platform, studioHome });
	if (defaults === undefined || configured === undefined) {
		return defaults;
	}

	return {
		...defaults,
		plugins: platform === "win32" ? normalizeWindowsPath(configured) : configured,
	};
}

function fromEnvironment(environment: NodeJS.ProcessEnv, name: string): string | undefined {
	const value = environment[name];
	return value === "" ? undefined : value;
}

function absoluteFromEnvironment(environment: NodeJS.ProcessEnv, name: string): string | undefined {
	const value = fromEnvironment(environment, name);
	if (value === undefined) {
		return undefined;
	}

	const result = absolutePathSchema(value);
	if (result instanceof type.errors) {
		throw new Error(`${name} ${result.summary}`);
	}

	return result;
}

function notFound(): Error {
	return new Error(`Roblox Studio not found. ${NOT_FOUND_HINT}`);
}

function findNewestStudioExecutable({
	entries,
	fileSystem,
	versionsDirectory,
}: {
	readonly entries: Array<Dirent>;
	readonly fileSystem: FileSystem;
	readonly versionsDirectory: string;
}): string | undefined {
	let newest: undefined | { mtimeMs: number; path: string };
	for (const entry of entries) {
		if (!entry.isDirectory()) {
			continue;
		}

		const executable = path.join(versionsDirectory, entry.name, WINDOWS_STUDIO_EXECUTABLE);
		const stat = fileSystem.statSync(executable, { throwIfNoEntry: false });
		if (stat === undefined) {
			continue;
		}

		if (newest === undefined || stat.mtimeMs > newest.mtimeMs) {
			newest = { mtimeMs: stat.mtimeMs, path: normalizeWindowsPath(executable) };
		}
	}

	return newest?.path;
}

function discoverWindows(fileSystem: FileSystem, environment: NodeJS.ProcessEnv): string {
	const localAppData = environment["LOCALAPPDATA"];
	if (localAppData === undefined || localAppData === "") {
		throw new Error(`Cannot locate Roblox Studio: LOCALAPPDATA is not set. ${NOT_FOUND_HINT}`);
	}

	const versionsDirectory = path.join(localAppData, "Roblox", "Versions");
	let entries: Array<Dirent>;
	try {
		entries = fileSystem.readdirSync(versionsDirectory, { withFileTypes: true });
	} catch {
		throw notFound();
	}

	const newest = findNewestStudioExecutable({ entries, fileSystem, versionsDirectory });
	if (newest === undefined) {
		throw notFound();
	}

	return newest;
}

function discoverMacOs(fileSystem: FileSystem): string {
	const executable = MACOS_STUDIO_EXECUTABLES.find((candidate) => {
		return fileSystem.existsSync(candidate);
	});
	if (executable === undefined) {
		throw notFound();
	}

	return executable;
}

function defaultUserDirectories({
	environment,
	homeDirectory,
	platform,
	studioHome,
}: {
	environment: NodeJS.ProcessEnv;
	homeDirectory: string;
	platform: NodeJS.Platform;
	studioHome: string | undefined;
}): undefined | UserDirectories {
	const localAppData = environment["LOCALAPPDATA"];
	if (platform === "win32" && localAppData !== undefined && localAppData !== "") {
		return {
			plugins: normalizeWindowsPath(path.join(localAppData, "Roblox", "Plugins")),
			state: normalizeWindowsPath(path.join(localAppData, "jest-roblox")),
		};
	}

	if (platform === "darwin") {
		return {
			plugins: path.posix.join(studioHome ?? homeDirectory, "Documents", "Roblox", "Plugins"),
			state: path.posix.join(homeDirectory, "Library", "Caches", "jest-roblox"),
		};
	}

	return undefined;
}
