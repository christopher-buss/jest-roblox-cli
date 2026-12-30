import type { ConfigRecord } from "@isentinel/config-loader";

import * as path from "node:path";
import process from "node:process";

import { nodeFileSystem } from "../../file-system/file-system.ts";
import { isAbsolutePath, normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";
import { nodeTsconfigReader, type TsconfigReader } from "../../tsconfig/tsconfig-mappings.ts";
import type { Config } from "../config-types.ts";
import { defaultLuauRoots, mergerDefaults } from "../merge/merger-functions.ts";
import { BASE_JOINING_KEYS } from "../options/options.ts";
import type { ResolvedConfig } from "../resolved/resolved-config.ts";
import { DEFAULT_CONFIG } from "../resolved/resolved-config.ts";
import { assertNoLegacyKeys, configSchema, validateConfig } from "./config-validation.ts";
import { type ConfigFileSeams, loadConfigFileAsync } from "./file-loader.ts";

const BASE_JOINING_PATHS = BASE_JOINING_KEYS.map((key) => ["test", key]);

/** Where a config load starts, plus the collaborators it reaches. */
export interface ConfigLoadRequest extends ConfigFileSeams {
	/** Explicit config file, relative to `cwd`. */
	readonly configPath?: string | undefined;
	/** Directory to search and resolve from. Defaults to `process.cwd()`. */
	readonly cwd?: string | undefined;
	/** Reads compiled output roots when a luauRoots merger extends defaults. */
	tsconfigReader?: TsconfigReader;
}

/** One package config, as declared and as resolved. */
export interface PackageConfig {
	/** The validated config without `DEFAULT_CONFIG` applied. */
	declared: Config;
	/** The same layers resolved, as {@link loadConfig} returns them. */
	resolved: ResolvedConfig;
}

/** Loads one workspace package's config. */
export type PackageConfigLoader = typeof loadPackageConfigAsync;

/**
 * Validate a config, flatten its `test` block and fill in defaults.
 *
 * @param config - Merged user config.
 * @returns The resolved config.
 * @throws If the config fails validation.
 */
export function resolveConfig(config: Config): ResolvedConfig {
	validateConfig(config);

	const { gameOutput, outputFile, test, ...rest } = config;

	const { coverage: isCoverageAlias, ...jestOptions } = test ?? {};
	const resolved: ResolvedConfig = { ...DEFAULT_CONFIG, ...jestOptions, ...rest };
	resolved.collectCoverage =
		jestOptions.collectCoverage ?? isCoverageAlias ?? resolved.collectCoverage;

	if (gameOutput !== undefined) {
		resolved.gameOutput =
			gameOutput === true ? path.join(resolved.rootDir, "game-output.log") : gameOutput;
	}

	if (outputFile !== undefined) {
		resolved.outputFile =
			outputFile === true ? path.join(resolved.rootDir, "jest-output.log") : outputFile;
	}

	return resolved;
}

/**
 * Load a package config once and return it both as declared and as resolved.
 *
 * @param request - Start point and load collaborators.
 * @returns The declared and the resolved config.
 * @rejects If the config is missing, invalid, ambiguous or fails to load.
 */
export async function loadPackageConfigAsync(request: ConfigLoadRequest): Promise<PackageConfig> {
	const { config, rootDirectory } = await loadMergedConfigAsync(request);

	return { declared: config, resolved: resolveConfig({ ...config, rootDir: rootDirectory }) };
}

/**
 * Load, merge and resolve the config found from `cwd` or named by
 * `configPath`.
 *
 * @param request - Start point and load collaborators.
 * @returns The resolved config.
 * @rejects If the config is missing, invalid, ambiguous or fails to load.
 */
export async function loadConfig(request: ConfigLoadRequest = {}): Promise<ResolvedConfig> {
	const { config, rootDirectory } = await loadMergedConfigAsync(request);

	return resolveConfig({ ...config, rootDir: rootDirectory });
}

function anchorPath(value: string, directory: string): string {
	// Unchanged spelling: `resolveUniverseAnchor` and
	// `filter-projects-by-files` compare prefixes against it.
	return isAbsolutePath(normalizeWindowsPath(value)) ? value : path.resolve(directory, value);
}

function isRecord(value: ConfigRecord[string]): value is ConfigRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function prepareFileLayer(layer: ConfigRecord, file: string): ConfigRecord {
	assertNoLegacyKeys(layer);
	const directory = path.dirname(file);
	const { rootDir, workspace } = layer;
	const anchored = { ...layer };
	if (typeof rootDir === "string") {
		anchored["rootDir"] = anchorPath(rootDir, directory);
	}

	if (isRecord(workspace) && typeof workspace["root"] === "string") {
		anchored["workspace"] = { ...workspace, root: anchorPath(workspace["root"], directory) };
	}

	return anchored;
}

async function loadMergedConfigAsync({
	configPath,
	cwd = process.cwd(),
	fileSystem = nodeFileSystem,
	tsconfigReader = nodeTsconfigReader,
	...otherSeams
}: ConfigLoadRequest): Promise<{ config: Config; rootDirectory: string }> {
	const seams = { ...otherSeams, fileSystem };
	const seen = { hasLuauRootsFunction: false };
	async function loadAsync(base: object): Promise<Config> {
		const loaded = await loadConfigFileAsync(
			{
				name: "jest",
				joinsBase: BASE_JOINING_PATHS,
				prepare(layer, file) {
					seen.hasLuauRootsFunction ||= typeof layer["luauRoots"] === "function";
					return prepareFileLayer(layer, file);
				},
				schema: configSchema,
			},
			{ base, configFile: configPath, cwd, seams },
		);
		return validateConfig({ ...loaded?.config });
	}

	const config = await loadAsync(mergerDefaults());
	const rootDirectory = config.rootDir ?? path.resolve(cwd);
	if (!seen.hasLuauRootsFunction) {
		return { config, rootDirectory };
	}

	const luauRoots = defaultLuauRoots(config, {
		fileSystem,
		rootDirectory,
		tsconfigReader,
	});
	return { config: await loadAsync(mergerDefaults(luauRoots)), rootDirectory };
}
