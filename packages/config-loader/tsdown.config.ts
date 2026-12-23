import { defineConfig } from "tsdown";

import { luauRawPlugin } from "./luau-raw-plugin.ts";

export default defineConfig({
	clean: true,
	dts: {
		generator: "oxc",
		tsc: {
			build: true,
		},
		tsconfig: "tsconfig.lib.json",
	},
	entry: ["src/index.ts"],
	fixedExtension: true,
	format: ["esm"],
	plugins: [luauRawPlugin()],
	publint: true,
	target: ["node26"],
});
