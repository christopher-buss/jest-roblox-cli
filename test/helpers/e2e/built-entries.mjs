import { registerHooks } from "node:module";

const BUILT = new Map(
	["cli", "index"].map((name) => [
		String(new URL(`../../../src/${name}.ts`, import.meta.url)),
		String(new URL(`../../../dist/${name}.mjs`, import.meta.url)),
	]),
);

registerHooks({
	resolve(specifier, context, nextResolve) {
		const resolved = nextResolve(specifier, context);
		const url = BUILT.get(resolved.url);
		return url === undefined ? resolved : { ...resolved, format: "module", url };
	},
});
