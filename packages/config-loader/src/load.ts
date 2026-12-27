import { findLute, type LuteBinary } from "@isentinel/luau-ast/lute";

import { type ArkErrors, type } from "arktype";
import assert from "node:assert/strict";
import * as path from "node:path";
import process from "node:process";

import { CONFIG_EXTENSIONS } from "./config-files.ts";
import {
	type ConfigRecord,
	type ConfigValue,
	isConfigRecord,
	parseConfigValue,
} from "./config-value.ts";
import type { PathSchema } from "./empty-tables.ts";
import { extendsList, resolveExtends } from "./layers/extends.ts";
import { basePathKey, type FileMerge, mergeFileLayer, pickSet } from "./layers/merge.ts";
import {
	type LuauFunctions,
	luauFunctionsOf,
	resolveLuauFunctionsAsync,
} from "./luau/functions.ts";
import { type LuauExport, readLuauConfigAsync } from "./luau/read-luau.ts";
import { type ConfigPorts, nodePorts } from "./ports.ts";

/**
 * The arktype `Type` a tool validates its config with.
 *
 * @template T - The validated shape of one config file's settings.
 */
export interface ConfigSchema<T> {
	(data: unknown): ArkErrors | T;
	/** The schema node the loader reads the shape at a key path from. */
	readonly internal: PathSchema;
}

/**
 * What a tool tells the loader about its config.
 *
 * @template T - The validated shape of one config file's settings.
 */
export interface ConfigSource<T extends object> {
	/**
	 * The config's base name: the loader finds `<name>.config.<extension>`,
	 * `.config/<name>.<extension>` or `.config/<name>.config.<extension>`.
	 */
	name: string;
	/**
	 * The key paths, such as `["test", "roots"]`, where a file's list joins the
	 * base's list, the file's items first. Elsewhere it replaces the base's.
	 */
	joinsBase?: ReadonlyArray<ReadonlyArray<string>>;
	/**
	 * The variable that names the tool's lute binary. The loader reads it
	 * before `LUTE_PATH`.
	 */
	luteVariable: string;
	/**
	 * Checks or rewrites one file's raw settings, `extends` removed, before
	 * their function values resolve and the schema validates them: refuse a
	 * removed key in words of the tool's own, or anchor a path to the file.
	 */
	prepare?: (layer: ConfigRecord, file: string) => ConfigRecord;
	/**
	 * Validates each file's settings once their function values resolve, and
	 * the merged result. Its shape also decides whether an empty Luau table is
	 * a list or a record.
	 */
	schema: ConfigSchema<T>;
}

/** Where to load a config from, and what lies under it. */
export interface LoadRequest {
	/**
	 * The layer under every config file, such as the tool's defaults and
	 * environment. A function value in the lowest file receives its value. The
	 * result holds it only at key paths a file sets.
	 */
	base?: object;
	/**
	 * A config file to load instead of discovering one, relative to `cwd`. A
	 * path without its extension, or a folder, resolves as an `extends` entry
	 * does.
	 */
	configFile?: string | undefined;
	/** The folder to discover a config file in. */
	cwd: string;
	/**
	 * The variables the lute binary is read from. Defaults to `process.env`.
	 */
	environment?: Readonly<Record<string, string | undefined>>;
	/** Replaces the Node-backed process surfaces, for tests. */
	ports?: Partial<ConfigPorts>;
}

/**
 * One loaded config.
 *
 * @template T - The validated shape of the config's settings.
 */
export interface LoadedConfig<T> {
	/** The merged settings at the key paths the file and its extends set. */
	config: T;
	/** The absolute path of the file the chain starts from. */
	file: string;
}

interface Context<T extends object> {
	readonly base: ConfigRecord;
	readonly binary: LuteBinary;
	readonly joinsBase: ReadonlySet<string>;
	readonly ports: ConfigPorts;
	readonly source: ConfigSource<T>;
}

interface FileLayer {
	readonly file: string;
	readonly functions?: LuauFunctions | undefined;
	readonly layer: ConfigRecord;
}

interface ChainStep {
	readonly chain: ReadonlyArray<string>;
	readonly from: FileLayer;
}

/**
 * Finds and loads a tool's config: one file and every file it extends, merged
 * with the extending file last and validated file by file.
 *
 * @template T - The validated shape of the config's settings.
 * @param source - What the tool tells the loader about its config.
 * @param request - Where to load from and what lies under the files.
 * @returns The loaded config, or `undefined` when the folder holds no config
 *   file and the request names none.
 * @rejects {Error} When a file is missing, unreadable, invalid, in an extends
 *   cycle, or exports an array of configs.
 */
export async function loadConfigAsync<T extends object>(
	source: ConfigSource<T>,
	request: LoadRequest,
): Promise<LoadedConfig<T> | undefined> {
	const found = await findAndReadAsync(source, request);
	if (found === undefined) {
		return undefined;
	}

	const { context, exported, file } = found;
	if (Array.isArray(exported)) {
		throw new Error(
			`${file} exports an array of configs, but ${source.name} reads one config. Export a single config.`,
		);
	}

	const functions = luauFunctionsOf({ configFile: file, paths: found.functions });
	return loadEntryAsync({ file, functions, layer: asLayer(exported, file) }, context);
}

/**
 * Finds and loads a tool's configs from a file that may export an array of
 * them. Each element resolves its own `extends` and validates alone; two or
 * more elements each need a unique `name`. A file that exports one config
 * loads as a list of one.
 *
 * @template T - The validated shape of each config's settings.
 * @param source - What the tool tells the loader about its config.
 * @param request - Where to load from and what lies under the files.
 * @returns The loaded configs in export order, or `undefined` when the folder
 *   holds no config file and the request names none.
 * @rejects {Error} When a file is missing, unreadable, invalid, in an extends
 *   cycle, or two elements share a name.
 */
export async function loadConfigListAsync<T extends object>(
	source: ConfigSource<T>,
	request: LoadRequest,
): Promise<Array<LoadedConfig<T>> | undefined> {
	const found = await findAndReadAsync(source, request);
	if (found === undefined) {
		return undefined;
	}

	const { context, exported, file, functions: paths } = found;
	const elements = Array.isArray(exported)
		? exported.map((element, index) => asLayer(element, elementLabel({ file, index })))
		: [asLayer(exported, file)];
	assertUniqueNames(elements, file);

	const loaded: Array<LoadedConfig<T>> = [];
	for (const [index, layer] of elements.entries()) {
		try {
			const prefix = Array.isArray(exported) ? [index + 1] : [];
			const functions = luauFunctionsOf({ configFile: file, paths, prefix });
			loaded.push(await loadEntryAsync({ file, functions, layer }, context));
		} catch (err) {
			assert(err instanceof Error, "the loader only throws Error");
			if (!Array.isArray(exported)) {
				throw err;
			}

			throw new Error(`${elementLabel({ file, index })}: ${err.message}`, { cause: err });
		}
	}

	return loaded;
}

function asLayer(value: ConfigValue, file: string): ConfigRecord {
	if (!isConfigRecord(value)) {
		throw new Error(`${file} must export a config object`);
	}

	return value;
}

function parseBase({ base }: LoadRequest): ConfigRecord {
	const value = parseConfigValue({ ...base });
	if (value instanceof type.errors) {
		throw new TypeError(`The base layer holds a value a config cannot hold: ${value.summary}`);
	}

	// Stryker disable next-line StringLiteral: spreading the base always gives a record, so asLayer never throws with this label
	return asLayer(value, "The base layer");
}

function contextOf<T extends object>(source: ConfigSource<T>, request: LoadRequest): Context<T> {
	return {
		base: parseBase(request),
		binary: findLute({
			environment: request.environment ?? process.env,
			variable: source.luteVariable,
		}),
		joinsBase: new Set(source.joinsBase?.map(basePathKey)),
		ports: { ...nodePorts(), ...request.ports },
		source,
	};
}

function isFile<T extends object>(file: string, { ports }: Context<T>): boolean {
	return ports.fileSystem.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

function discoverConfigFile<T extends object>(
	directory: string,
	context: Context<T>,
): string | undefined {
	const { name } = context.source;
	const found = CONFIG_EXTENSIONS.flatMap((extension) => {
		return [
			path.join(directory, `${name}.config.${extension}`),
			path.join(directory, ".config", `${name}.${extension}`),
			path.join(directory, ".config", `${name}.config.${extension}`),
		];
	})
		.filter((file) => isFile(file, context))
		.toSorted();
	if (found.length > 1) {
		const list = found.map((file) => path.relative(directory, file)).join(", ");
		throw new Error(`Found ${list} in ${directory}. Keep one ${name} config file.`);
	}

	return found[0];
}

function resolveConfigPath<T extends object>(
	target: string,
	context: Context<T>,
): string | undefined {
	const stats = context.ports.fileSystem.statSync(target, { throwIfNoEntry: false });
	if (stats?.isFile() === true) {
		return target;
	}

	if (stats?.isDirectory() === true) {
		return discoverConfigFile(target, context);
	}

	return CONFIG_EXTENSIONS.map((extension) => `${target}.${extension}`).find((file) => {
		return isFile(file, context);
	});
}

function findConfigFile<T extends object>(
	context: Context<T>,
	request: LoadRequest,
): string | undefined {
	if (request.configFile === undefined) {
		return discoverConfigFile(request.cwd, context);
	}

	const requested = path.resolve(request.cwd, request.configFile);
	const file = resolveConfigPath(requested, context);
	if (file === undefined) {
		throw new Error(`Config file not found: ${requested}`);
	}

	return file;
}

async function readExportAsync<T extends object>(
	file: string,
	{ binary, ports, source }: Context<T>,
): Promise<LuauExport> {
	if (path.extname(file) !== ".luau") {
		return { exported: await ports.importScript(file), functions: [] };
	}

	return readLuauConfigAsync({ binary, configFile: file, schema: source.schema.internal }, ports);
}

async function findAndReadAsync<T extends object>(
	source: ConfigSource<T>,
	request: LoadRequest,
): Promise<(LuauExport & { context: Context<T>; file: string }) | undefined> {
	const context = contextOf(source, request);
	const file = findConfigFile(context, request);
	if (file === undefined) {
		return undefined;
	}

	return { ...(await readExportAsync(file, context)), context, file };
}

function validate<T extends object>(schema: ConfigSchema<T>, { file, layer }: FileLayer): T {
	const result = schema(layer);
	if (result instanceof type.errors) {
		throw new Error(`Invalid config in ${file}: ${result.summary}`);
	}

	return result;
}

async function loadEntryAsync<T extends object>(
	entry: FileLayer,
	context: Context<T>,
): Promise<LoadedConfig<T>> {
	const { joinsBase, source } = context;
	const layers = await collectLayersAsync({ chain: [entry.file], from: entry }, context);
	let below: FileMerge = { merged: context.base, set: {} };
	for (const { file, functions, layer: raw } of layers) {
		const layer =
			functions === undefined
				? raw
				: await resolveLuauFunctionsAsync(
						{ below: below.merged, functions, layer: raw },
						{ ...context, schema: source.schema.internal },
					);
		const step = mergeFileLayer({ above: layer, below, joinsBase });
		validate(source.schema, { file, layer: step.resolved });
		({ below } = step);
	}

	const layer = pickSet(below.merged, below.set);
	return { config: validate(source.schema, { file: entry.file, layer }), file: entry.file };
}

function elementLabel({ file, index }: { file: string; index: number }): string {
	return `Config at index ${String(index)} of ${file}`;
}

function assertUniqueNames(elements: ReadonlyArray<ConfigRecord>, file: string): void {
	if (elements.length < 2) {
		return;
	}

	const rule = `A file that exports ${String(elements.length)} configs needs a unique \`name\` on each.`;
	const seen = new Set<string>();
	for (const [index, { name }] of elements.entries()) {
		const label = elementLabel({ file, index });
		if (typeof name !== "string") {
			throw new TypeError(`${label} has no \`name\`. ${rule}`);
		}

		if (seen.has(name)) {
			throw new Error(`${label} repeats the name "${name}". ${rule}`);
		}

		seen.add(name);
	}
}

async function collectExtendsAsync<T extends object>(
	{ chain, from }: ChainStep,
	context: Context<T>,
): Promise<Array<FileLayer>> {
	const subtrees: Array<Array<FileLayer>> = [];
	for (const entry of extendsList(from)) {
		const resolved = resolveExtends({ entry, from: from.file }, context.ports);
		const target = resolved === undefined ? undefined : resolveConfigPath(resolved, context);
		if (target === undefined) {
			throw new Error(`Failed to resolve extends "${entry}" from ${from.file}.`);
		}

		if (chain.includes(target)) {
			throw new Error(`Circular extends detected: ${[...chain, target].join(" -> ")}.`);
		}

		const { exported, functions: paths } = await readExportAsync(target, context);
		if (Array.isArray(exported)) {
			throw new Error(
				`${target} exports an array of configs, which extends cannot name. Extend a file that exports one config.`,
			);
		}

		const step = {
			chain: [...chain, target],
			from: {
				file: target,
				functions: luauFunctionsOf({ configFile: target, paths }),
				layer: asLayer(exported, target),
			},
		};
		subtrees.push(await collectLayersAsync(step, context));
	}

	return subtrees.toReversed().flat();
}

async function collectLayersAsync<T extends object>(
	step: ChainStep,
	context: Context<T>,
): Promise<Array<FileLayer>> {
	const { file, functions, layer } = step.from;
	const { extends: _extends, ...settings } = layer;
	const own = context.source.prepare?.(settings, file) ?? settings;

	return [...(await collectExtendsAsync(step, context)), { file, functions, layer: own }];
}
