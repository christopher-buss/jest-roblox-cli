import type { LuteBinary } from "@isentinel/luau-ast/lute";

import assert from "node:assert/strict";

import { type ConfigRecord, type ConfigValue, isConfigRecord } from "../config-value.ts";
import { emptyTablesToListsAt, type PathSchema } from "../empty-tables.ts";
import type { LutePorts } from "../ports.ts";
import { formatKeyPath, type LuauKeyPath } from "./bootstrap-output.ts";
import { callLuauFunctionsAsync } from "./lute.ts";

export interface LuauFunctions {
	readonly configFile: string;
	readonly paths: ReadonlyArray<LuauKeyPath>;
	readonly prefix: LuauKeyPath;
}

interface LuauFunctionContext {
	readonly binary: LuteBinary;
	readonly ports: LutePorts;
	readonly schema: PathSchema;
}

interface LuauLayer {
	readonly below: ConfigRecord;
	readonly functions: LuauFunctions;
	readonly layer: ConfigRecord;
}

interface KeyPathSet {
	readonly keys: LuauKeyPath;
	readonly leaf: ConfigValue;
}

export function placeLuauFunctions(
	value: ConfigValue,
	paths: ReadonlyArray<LuauKeyPath>,
): ConfigValue {
	let placed = value;
	for (const keys of paths) {
		placed = setAt(placed, {
			keys,
			leaf: () => {
				throw new Error(
					`The Luau function value at ${formatKeyPath(keys)} was never called.`,
				);
			},
		});
	}

	return placed;
}

export function luauFunctionsOf({
	configFile,
	paths,
	prefix = [],
}: {
	configFile: string;
	paths: ReadonlyArray<LuauKeyPath>;
	prefix?: LuauKeyPath;
}): LuauFunctions | undefined {
	const own = paths.filter((keys) => prefix.every((key, index) => keys[index] === key));
	return own.length === 0 ? undefined : { configFile, paths: own, prefix };
}

export async function resolveLuauFunctionsAsync(
	{ below, functions, layer }: LuauLayer,
	{ binary, ports, schema }: LuauFunctionContext,
): Promise<ConfigRecord> {
	const { configFile, prefix } = functions;
	const paths = functions.paths.map((keys) => keys.slice(prefix.length));
	const calls = paths.map((keys) => {
		return { below: valueAt(below, keys), path: [...prefix, ...keys] };
	});
	const results = await callLuauFunctionsAsync({ binary, calls, configFile }, ports);
	let resolved: ConfigValue = layer;
	for (const [index, keys] of paths.entries()) {
		const result = emptyTablesToListsAt(results[index], { path: keys.map(String), schema });
		resolved = setAt(resolved, { keys, leaf: () => result });
	}

	assert(isConfigRecord(resolved), "setting a key path keeps a record a record");
	return resolved;
}

function setAt(value: ConfigValue, { keys, leaf }: KeyPathSet): ConfigValue {
	const [key, ...rest] = keys;
	if (key === undefined) {
		return leaf;
	}

	if (typeof key === "number") {
		assert(Array.isArray(value), "a numbered key path step indexes a list");
		return value.map((entry, index) => {
			return index === key - 1 ? setAt(entry, { keys: rest, leaf }) : entry;
		});
	}

	assert(isConfigRecord(value), "a named key path step indexes a record");
	return { ...value, [key]: setAt(value[key], { keys: rest, leaf }) };
}

function valueAt(value: ConfigValue, keys: LuauKeyPath): ConfigValue {
	let current = value;
	for (const key of keys) {
		current = isConfigRecord(current) ? current[String(key)] : undefined;
	}

	return current;
}
