import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import url from "node:url";

/** A Vite and Rolldown plugin. */
interface LuauRawPlugin {
	/** The plugin's name in build output. */
	name: string;
	/** Gives a `.luau` module's source as its default export. */
	load: (id: string) => string | undefined;
}

/**
 * Imports a `.luau` file as its source text, for the bundler and test runner
 * of a package that imports `@isentinel/config-loader` from source.
 *
 * @returns A plugin for the `plugins` list of a Vite or tsdown config.
 */
export function luauRawPlugin(): LuauRawPlugin {
	return {
		name: "luau-raw",
		load(id) {
			return id.endsWith(".luau") ? luauSourceModule(id) : undefined;
		},
	};
}

/**
 * Makes Node import a `.luau` file as its source text, as
 * {@link luauRawPlugin} does for a bundler, for a script that runs from
 * source. Only imports made after the call see it.
 */
export function registerLuauRawHooks(): void {
	registerHooks({
		load(moduleUrl, context, nextLoad) {
			if (!moduleUrl.endsWith(".luau")) {
				return nextLoad(moduleUrl, context);
			}

			return {
				format: "module",
				shortCircuit: true,
				source: luauSourceModule(url.fileURLToPath(moduleUrl)),
			};
		},
	});
}

function luauSourceModule(file: string): string {
	return `export default ${JSON.stringify(readFileSync(file, "utf-8"))};`;
}
