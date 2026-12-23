import assert from "node:assert/strict";

import { type ConfigRecord, type ConfigValue, isConfigRecord } from "../config-value.ts";

/**
 * A layer over a config of type `T`: any of its settings, records partial at
 * every depth.
 *
 * @template T - The merged config's type.
 */
export type Overlay<T> = {
	[K in keyof T]?:
		| (T[K] extends ReadonlyArray<unknown> ? T[K] : T[K] extends object ? Overlay<T[K]> : T[K])
		| undefined;
};

export interface FileMerge {
	readonly merged: ConfigRecord;
	readonly set: SetKeys;
}

type SetPaths = SetKeys | true;

interface SetKeys {
	[key: string]: SetPaths;
}

interface FileLayerResult {
	readonly below: FileMerge;
	readonly resolved: ConfigRecord;
}

interface LayerPair {
	readonly above: ConfigRecord;
	readonly below: ConfigRecord;
}

interface FileValueStep {
	readonly below: ConfigValue;
	readonly joinsBase: ReadonlySet<string>;
	readonly path: ReadonlyArray<string>;
	readonly set: SetPaths | undefined;
}

interface FileStep extends FileValueStep {
	readonly above: ConfigRecord;
	readonly below: ConfigRecord;
}

interface FileStepResult {
	readonly merged: ConfigRecord;
	readonly resolved: ConfigRecord;
	readonly set: SetKeys;
}

interface FileValueResult {
	readonly merged: ConfigValue;
	readonly resolved: ConfigValue;
	readonly set: SetPaths;
}

/**
 * Merges a tool's own layers, such as its defaults, environment and flags: a
 * later layer wins, records merge key by key, a list replaces the list below
 * it, an `undefined` value leaves the value below in place, and a function
 * value `(below) => merged` receives the merged value of the layers below it.
 *
 * @template T - The merged config's type.
 * @param base - The lowest layer, which holds every setting.
 * @param layers - The layers above it, lowest first.
 * @returns The merged config.
 */
export function mergeLayers<T extends object>(base: T, ...layers: ReadonlyArray<Overlay<T>>): T {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a typed config is a record of config values.
	const [first, ...rest] = [base, ...layers] as ReadonlyArray<ConfigRecord>;
	let merged: ConfigRecord = { ...first };
	for (const layer of rest) {
		merged = mergeRecords({ above: layer, below: merged });
	}

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the merge keeps every key of `base`, and each layer's values are `T`'s.
	return merged as unknown as T;
}

export function basePathKey(path: ReadonlyArray<string>): string {
	return JSON.stringify(path);
}

export function mergeFileLayer({
	above,
	below,
	joinsBase,
}: {
	readonly above: ConfigRecord;
	readonly below: FileMerge;
	readonly joinsBase: ReadonlySet<string>;
}): FileLayerResult {
	const step = mergeFileRecord({
		above,
		below: below.merged,
		joinsBase,
		path: [],
		set: below.set,
	});
	return { below: { merged: step.merged, set: step.set }, resolved: step.resolved };
}

export function pickSet(merged: ConfigRecord, set: SetKeys): ConfigRecord {
	const result: ConfigRecord = {};
	for (const [key, inner] of Object.entries(set)) {
		const value = merged[key];
		if (inner === true) {
			result[key] = value;
		} else {
			assert(isConfigRecord(value), "a file that sets keys inside a value sets a record");
			result[key] = pickSet(value, inner);
		}
	}

	return result;
}

function mergeRecords({ above, below }: LayerPair): ConfigRecord {
	// Stryker disable next-line ArrayDeclaration: with no joinsBase keys the path is never read
	return mergeFileRecord({ above, below, joinsBase: new Set(), path: [], set: undefined }).merged;
}

function childSet(set: SetPaths | undefined, key: string): SetPaths | undefined {
	return set === true ? true : set?.[key];
}

function mergeFileValue(
	value: ConfigValue,
	{ below, joinsBase, path, set }: FileValueStep,
): FileValueResult {
	if (typeof value === "function") {
		const result = value(below);
		return { merged: result, resolved: result, set: true };
	}

	if (isConfigRecord(value)) {
		const step = mergeFileRecord({
			above: value,
			below: isConfigRecord(below) ? below : {},
			joinsBase,
			path,
			set,
		});
		return { ...step, set: set === true ? true : step.set };
	}

	if (
		Array.isArray(value) &&
		Array.isArray(below) &&
		(set !== undefined || joinsBase.has(basePathKey(path)))
	) {
		return { merged: [...value, ...below], resolved: value, set: true };
	}

	return { merged: value, resolved: value, set: true };
}

function mergeFileRecord({ above, below, joinsBase, path, set }: FileStep): FileStepResult {
	const merged: ConfigRecord = { ...below };
	const resolved: ConfigRecord = {};
	const nextSet: SetKeys = set === true ? {} : { ...set };
	for (const [key, value] of Object.entries(above)) {
		if (value === undefined) {
			continue;
		}

		const step = mergeFileValue(value, {
			below: below[key],
			joinsBase,
			path: [...path, key],
			set: childSet(set, key),
		});
		merged[key] = step.merged;
		resolved[key] = step.resolved;
		nextSet[key] = step.set;
	}

	return { merged, resolved, set: nextSet };
}
