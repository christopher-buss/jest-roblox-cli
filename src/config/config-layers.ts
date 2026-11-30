import type { LoadConfigOptions, ResolvedConfig } from "c12";
import { defuFn } from "defu";
import { createRequire } from "node:module";
import * as path from "node:path";

import type { FileSystem } from "../utils/file-system.ts";
import { isAbsolutePath, normalizeWindowsPath } from "../utils/normalize-windows-path.ts";
import { isSeaBuild } from "../utils/sea.ts";
import type { Config } from "./config-types.ts";
import { validateConfigLayer } from "./config-validation.ts";
import type { ConfigLoader, ConfigLoadOptions } from "./loader.ts";
import { loadLuauConfig } from "./luau-config-loader.ts";

export type ConfigLoadContext = Required<
	Pick<ConfigLoadOptions, "childProcess" | "configLoader" | "fileSystem">
>;

export interface ConfigLayer {
	config: Config;
	configFile?: string | undefined;
}

interface ConfigModule {
	readonly default?: unknown;
}

interface ExtendsLayerRequest {
	canonicalFile: string;
	context: ConfigLoadContext;
	extendList: Array<string>;
	visited: Set<string>;
}

export async function invokeC12({
	configFile,
	configLoader,
	cwd,
	fileSystem,
}: {
	readonly configFile: string | undefined;
	readonly configLoader: ConfigLoader;
	readonly cwd: string;
	readonly fileSystem: FileSystem;
}): Promise<ResolvedConfig<Config>> {
	let options: LoadConfigOptions<Config> = {
		name: "jest",
		configFileRequired: configFile !== undefined,
		cwd,
		dotenv: false,
		extend: false,
		globalRc: false,
		merger,
		omit$Keys: true,
		packageJson: false,
		rcFile: false,
	};
	if (configFile !== undefined) {
		options = { ...options, configFile };
	}

	return isSeaBuild()
		? configLoader<Config>({ ...options, import: async (id) => seaImport(id, fileSystem) })
		: configLoader<Config>(options);
}

export function isLuauConfigPath(filePath: string): boolean {
	return filePath.endsWith(".luau");
}

export async function loadLuauLayer({
	configFile,
	context,
	requested,
}: {
	readonly configFile: string;
	readonly context: ConfigLoadContext;
	readonly requested: string;
}): Promise<ConfigLayer> {
	const { childProcess, fileSystem } = context;
	if (!fileSystem.existsSync(configFile)) {
		throw new Error(`Config file not found: ${requested}`);
	}

	const config = validateConfigLayer(
		await loadLuauConfig(configFile, { childProcess, fileSystem }),
	);
	return { config, configFile };
}

export async function processExtends({
	context,
	result,
	visited,
}: {
	readonly context: ConfigLoadContext;
	readonly result: ConfigLayer;
	readonly visited: Set<string>;
}): Promise<Config> {
	// Resolve `extends` here, not in c12: c12 issue #57 doubles the dirname of
	// relative paths.
	const { fileSystem } = context;
	const loadedConfig = result.config;
	const loadedFile = result.configFile;

	if (loadedFile === undefined || !fileSystem.existsSync(loadedFile)) {
		return loadedConfig;
	}

	const canonicalFile = path.resolve(loadedFile);
	const anchored = anchorWorkspaceRoot(loadedConfig, path.dirname(canonicalFile));
	if (visited.has(canonicalFile)) {
		const cycle = [...visited, canonicalFile].join(" -> ");
		throw new Error(`Circular extends detected: ${cycle}.`);
	}

	const { extends: extendsValue, ...configWithoutExtends } = anchored;
	if (extendsValue === undefined) {
		return anchored;
	}

	visited.add(canonicalFile);
	try {
		const extendList = Array.isArray(extendsValue) ? extendsValue : [extendsValue];
		const layers = await loadExtendsLayers({ canonicalFile, context, extendList, visited });
		return merger(configWithoutExtends, ...layers);
	} finally {
		visited.delete(canonicalFile);
	}
}

async function seaImport(id: string, fileSystem: FileSystem): Promise<ConfigModule | JSONValue> {
	if (id.endsWith(".json")) {
		const content = await fileSystem.promises.readFile(id, "utf-8");
		return JSON.parse(content);
	}

	const requireConfig: (moduleId: string) => ConfigModule = createRequire(id);
	return requireConfig(id);
}

function merger(...sources: Array<Config | null | undefined>): Config {
	return defuFn({}, ...sources);
}

function anchorWorkspaceRoot(config: Config, baseDirectory: string): Config {
	const { workspace } = config;
	if (workspace?.root === undefined || isAbsolutePath(normalizeWindowsPath(workspace.root))) {
		return config;
	}

	return {
		...config,
		workspace: { ...workspace, root: path.resolve(baseDirectory, workspace.root) },
	};
}

function anchorLayerRootDirectory(config: Config, configFile: string | undefined): Config {
	const { rootDir } = config;
	if (
		configFile === undefined ||
		rootDir === undefined ||
		isAbsolutePath(normalizeWindowsPath(rootDir))
	) {
		return config;
	}

	return { ...config, rootDir: path.resolve(path.dirname(configFile), rootDir) };
}

async function loadExtendsLayers({
	canonicalFile,
	context,
	extendList,
	visited,
}: ExtendsLayerRequest): Promise<Array<Config>> {
	const configFileDirectory = path.dirname(canonicalFile);
	const layers: Array<Config> = [];

	for (const entry of extendList) {
		const target = path.isAbsolute(entry) ? entry : path.resolve(configFileDirectory, entry);

		let extendedResult;
		try {
			extendedResult = isLuauConfigPath(target)
				? await loadLuauLayer({ configFile: target, context, requested: entry })
				: await invokeC12({
						configFile: target,
						configLoader: context.configLoader,
						cwd: path.dirname(target),
						fileSystem: context.fileSystem,
					});
		} catch (err) {
			throw new Error(`Failed to resolve extends "${entry}" from "${canonicalFile}".`, {
				cause: err,
			});
		}

		const { config, configFile } = extendedResult;
		const result = { ...extendedResult, config: anchorLayerRootDirectory(config, configFile) };
		layers.push(await processExtends({ context, result, visited }));
	}

	return layers;
}
