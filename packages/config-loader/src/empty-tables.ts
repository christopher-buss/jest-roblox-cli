import { type ConfigValue, isConfigRecord } from "./config-value.ts";

/**
 * The part of an arktype schema node the loader reads a key path's shape from.
 */
export interface PathSchema {
	/** The schema node at a key path. */
	get(...path: Array<number | string>): {
		/** Whether the node accepts a value. */
		allows(value: unknown): boolean;
	};
	/** The node's serialized form, which Luau types are written from. */
	readonly json: JSONValue;
}

interface Visit {
	readonly path: ReadonlyArray<number | string>;
	readonly schema: PathSchema;
}

export function emptyTablesToListsAt(value: ConfigValue, at: Visit): ConfigValue {
	if (Array.isArray(value)) {
		return value.map((entry, index) => {
			return emptyTablesToListsAt(entry, { ...at, path: [...at.path, index] });
		});
	}

	if (!isConfigRecord(value)) {
		return value;
	}

	const entries = Object.entries(value);
	if (entries.length === 0 && at.path.length > 0 && wantsList(at)) {
		return [];
	}

	return Object.fromEntries(
		entries.map(([key, entry]) => {
			return [key, emptyTablesToListsAt(entry, { ...at, path: [...at.path, key] })];
		}),
	);
}

export function emptyTablesToLists(layer: ConfigValue, schema: PathSchema): ConfigValue {
	return emptyTablesToListsAt(layer, { path: [], schema });
}

function wantsList({ path, schema }: Visit): boolean {
	let target;
	try {
		target = schema.get(...path);
	} catch {
		return false;
	}

	return target.allows([]) && !target.allows({});
}
