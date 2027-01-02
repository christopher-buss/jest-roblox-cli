import * as path from "node:path";

import { type ConfigRecord, isConfigRecord } from "../config-value.ts";
import type { ConfigPorts } from "../ports.ts";

interface ExtendsEntry {
	readonly entry: string;
	readonly from: string;
}

export function extendsList({ file, layer }: { file: string; layer: ConfigRecord }): Array<string> {
	const { extends: value } = layer;
	if (value === undefined || (isConfigRecord(value) && Object.keys(value).length === 0)) {
		return [];
	}

	if (typeof value === "string") {
		return [value];
	}

	if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
		return value;
	}

	throw new Error(`${file} sets extends to something that is not a path or a list of paths.`);
}

export function resolveExtends(
	{ entry, from }: ExtendsEntry,
	{ resolvePackage }: Pick<ConfigPorts, "resolvePackage">,
): string | undefined {
	if (entry.startsWith(".") || path.isAbsolute(entry)) {
		return path.resolve(path.dirname(from), entry);
	}

	return resolvePackage(entry, from);
}
