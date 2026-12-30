import process from "node:process";
import { keys } from "remeda";

import { type FileSystem, nodeFileSystem } from "../../file-system/file-system.ts";
import { resolveLuauRoots } from "../../shadow/roots/luau-roots.ts";
import { nodeTsconfigReader, type TsconfigReader } from "../../tsconfig/tsconfig-mappings.ts";
import type { Config } from "../config-types.ts";
import { defaultFormatters } from "../formatters/default-formatters.ts";
import { MERGER_KINDS, type MergerKey } from "../options/option-row.ts";
import { isTestKey } from "../options/options.ts";
import { resolveLayoutProject } from "../projects/rojo-project.ts";
import type { ResolvedConfig } from "../resolved/resolved-config.ts";
import { DEFAULT_CONFIG } from "../resolved/resolved-config.ts";

type MergerDefault = NonNullable<ResolvedConfig[MergerKey]>;

export function mergerDefaults(luauRoots: Array<string> = []): Record<string, unknown> {
	const root: Record<string, MergerDefault> = {};
	const test: Record<string, MergerDefault> = {};
	for (const key of keys(MERGER_KINDS)) {
		(isTestKey(key) ? test : root)[key] = defaultForMergerKey(key);
	}

	return { ...root, luauRoots, test };
}

export function defaultLuauRoots(
	config: Config,
	{
		fileSystem = nodeFileSystem,
		rootDirectory = process.cwd(),
		tsconfigReader = nodeTsconfigReader,
	}: { fileSystem?: FileSystem; rootDirectory?: string; tsconfigReader?: TsconfigReader } = {},
): Array<string> {
	const resolved = {
		...DEFAULT_CONFIG,
		...config.test,
		rojoProject: config.rojoProject,
		rootDir: rootDirectory,
	} satisfies ResolvedConfig;
	return resolveLuauRoots({
		config: resolveLayoutProject({ config: resolved, fileSystem }),
		fileSystem,
		tsconfigReader,
	});
}

function defaultForMergerKey(key: MergerKey): MergerDefault {
	const defaultValue = key === "formatters" ? defaultFormatters() : DEFAULT_CONFIG[key];
	if (Array.isArray(defaultValue)) {
		return structuredClone(defaultValue);
	}

	if (MERGER_KINDS[key] === "array") {
		return [];
	}

	return {};
}
