import { type } from "arktype";
import * as os from "node:os";
import * as path from "node:path";
import process from "node:process";

import { absolutePathSchema } from "../../config/option-schemas.ts";
import { errorMessage } from "../../utils/error-message.ts";
import { isFileNotFound } from "../../utils/file-not-found.ts";
import type { FileSystem } from "../../utils/file-system.ts";
import { nodeFileSystem } from "../../utils/file-system.ts";
import { normalizeWindowsPath } from "../../utils/normalize-windows-path.ts";
import { StudioNotFoundError } from "./not-found-error.ts";

export interface StudioDiscoveryOptions {
	environment?: NodeJS.ProcessEnv | undefined;
	fileSystem?: FileSystem;
	override?: string | undefined;
	platform?: NodeJS.Platform | undefined;
	warn?: (message: string) => void;
}

interface StudioExecutable {
	readonly mtimeMs: number;
	readonly path: string;
}

const STUDIO_PATH_ENV = "JEST_ROBLOX_STUDIO_PATH";
const PLUGINS_DIRECTORY_ENV = "JEST_ROBLOX_PLUGINS_DIR";
const DISCOVERY_ENV = "JEST_ROBLOX_STUDIO_DISCOVERY";
export const STUDIO_HOME_ENV = "JEST_ROBLOX_STUDIO_HOME";

const WINDOWS_STUDIO_EXECUTABLE = "RobloxStudioBeta.exe";
const MACOS_STUDIO_EXECUTABLES = [
	"Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio",
	"Applications/RobloxStudio.app/Contents/MacOS/RobloxStudioBeta",
];

const STUDIO_PATH_SOURCES = "studioPath (config key, --studioPath, or JEST_ROBLOX_STUDIO_PATH)";
const NOT_FOUND_HINT = `Install Roblox Studio, or set ${STUDIO_PATH_SOURCES}.`;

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

export function hasStudioHome(environment: NodeJS.ProcessEnv): boolean {
	return fromEnvironment(environment, STUDIO_HOME_ENV) !== undefined;
}

export function configuredStudioHome({
	environment,
	platform,
}: {
	readonly environment: NodeJS.ProcessEnv;
	readonly platform: NodeJS.Platform;
}): string | undefined {
	if (platform !== "darwin" && hasStudioHome(environment)) {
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
	warn = writeWarning,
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
				`or set ${STUDIO_PATH_SOURCES}.`,
		);
	}

	if (platform === "win32") {
		return discoverWindows({ environment, fileSystem, warn });
	}

	if (platform === "darwin") {
		return discoverMacOs({ environment, fileSystem, warn });
	}

	throw new StudioNotFoundError(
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
	const configured =
		pluginsDirectory ?? absoluteFromEnvironment(environment, PLUGINS_DIRECTORY_ENV);
	const defaults = defaultUserDirectories({ environment, homeDirectory, platform });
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

function writeWarning(message: string): void {
	process.stderr.write(`${message}\n`);
}

function searchError(directory: string, cause: unknown): Error {
	return new Error(
		`Cannot search for Roblox Studio in ${directory}: ${errorMessage(cause)}. ` +
			`Set ${STUDIO_PATH_SOURCES}, or run the tests with --backend open-cloud.`,
		{ cause },
	);
}

function findExecutables(
	candidates: ReadonlyArray<string>,
	{ fileSystem, warn }: Required<Pick<StudioDiscoveryOptions, "fileSystem" | "warn">>,
): Array<StudioExecutable> {
	const failures: Array<{ readonly cause: unknown; readonly directory: string }> = [];
	const found: Array<StudioExecutable> = [];
	for (const candidate of candidates) {
		try {
			const stat = fileSystem.statSync(candidate, { throwIfNoEntry: false });
			if (stat !== undefined) {
				found.push({ mtimeMs: stat.mtimeMs, path: candidate });
			}
		} catch (err) {
			failures.push({ cause: err, directory: path.dirname(candidate) });
		}
	}

	const [firstFailure] = failures;
	if (firstFailure !== undefined && found.length === 0) {
		throw searchError(firstFailure.directory, firstFailure.cause);
	}

	for (const { cause, directory } of failures) {
		warn(
			`Warning: Skipped ${directory} in the search for Roblox Studio: ${errorMessage(cause)}`,
		);
	}

	return found;
}

function listVersionExecutables(fileSystem: FileSystem, versionsDirectory: string): Array<string> {
	try {
		return fileSystem
			.readdirSync(versionsDirectory, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => {
				return path.posix.join(versionsDirectory, entry.name, WINDOWS_STUDIO_EXECUTABLE);
			});
	} catch (err) {
		if (isFileNotFound(err)) {
			throw new StudioNotFoundError(
				`Roblox Studio not found: ${versionsDirectory} does not exist. ${NOT_FOUND_HINT}`,
				{ cause: err },
			);
		}

		throw searchError(versionsDirectory, err);
	}
}

function discoverWindows({
	environment,
	fileSystem,
	warn,
}: Required<Pick<StudioDiscoveryOptions, "fileSystem" | "warn">> & {
	environment: NodeJS.ProcessEnv;
}): string {
	const localAppData = environment["LOCALAPPDATA"];
	if (localAppData === undefined || localAppData === "") {
		throw new StudioNotFoundError(
			`Cannot locate Roblox Studio: LOCALAPPDATA is not set. ${NOT_FOUND_HINT}`,
		);
	}

	const versionsDirectory = normalizeWindowsPath(path.join(localAppData, "Roblox", "Versions"));
	const executables = findExecutables(listVersionExecutables(fileSystem, versionsDirectory), {
		fileSystem,
		warn,
	});
	let newest: StudioExecutable | undefined;
	for (const executable of executables) {
		if (newest === undefined || executable.mtimeMs > newest.mtimeMs) {
			newest = executable;
		}
	}

	if (newest === undefined) {
		throw new StudioNotFoundError(
			`Roblox Studio not found: no version folder in ${versionsDirectory} holds ` +
				`${WINDOWS_STUDIO_EXECUTABLE}. ${NOT_FOUND_HINT}`,
		);
	}

	return newest.path;
}

function discoverMacOs({
	environment,
	...options
}: Required<Pick<StudioDiscoveryOptions, "fileSystem" | "warn">> & {
	environment: NodeJS.ProcessEnv;
}): string {
	const roots = [fromEnvironment(environment, STUDIO_HOME_ENV), "/"].filter(
		(root) => root !== undefined,
	);
	const candidates = roots.flatMap((root) => {
		return MACOS_STUDIO_EXECUTABLES.map((file) => path.posix.join(root, file));
	});
	const [executable] = findExecutables(candidates, options);
	if (executable === undefined) {
		throw new StudioNotFoundError(`Roblox Studio not found. ${NOT_FOUND_HINT}`);
	}

	return executable.path;
}

function defaultUserDirectories({
	environment,
	homeDirectory,
	platform,
}: {
	environment: NodeJS.ProcessEnv;
	homeDirectory: string;
	platform: NodeJS.Platform;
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
			plugins: path.posix.join(homeDirectory, "Documents", "Roblox", "Plugins"),
			state: path.posix.join(homeDirectory, "Library", "Caches", "jest-roblox"),
		};
	}

	return undefined;
}
