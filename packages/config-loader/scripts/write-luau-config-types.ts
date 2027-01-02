import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import * as path from "node:path";

import { registerLuauRawHooks } from "../luau-raw-plugin.ts";

/**
 * Where a tool commits its Luau config type module, relative to its package.
 */
export const LUAU_CONFIG_TYPES_MODULE = "luau/types/config.luau";

/** A tool's Luau config type module to regenerate. */
export interface LuauConfigTypesScript {
	/** The tool's package folder. */
	readonly packageRoot: string;
	/**
	 * Imports the tool's render module and gives the module source. It runs
	 * once `.luau` imports load as source text.
	 */
	readonly renderAsync: () => Promise<string>;
}

/**
 * Renders a tool's Luau config type module, formats it with StyLua and writes
 * it to {@link LUAU_CONFIG_TYPES_MODULE} in the tool's package.
 *
 * @param script - The tool's package and render step.
 */
export async function writeConfigTypesModuleAsync({
	packageRoot,
	renderAsync,
}: LuauConfigTypesScript): Promise<void> {
	registerLuauRawHooks();
	const target = path.join(packageRoot, LUAU_CONFIG_TYPES_MODULE);
	const formatted = execFileSync(
		"stylua",
		["--search-parent-directories", "--stdin-filepath", target, "-"],
		{ encoding: "utf-8", input: await renderAsync(), timeout: 30_000, windowsHide: true },
	);
	writeFileSync(target, formatted);
}
