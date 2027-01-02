import { defineConfig } from "tsdown";

export default defineConfig({
	clean: true,
	dts: {
		generator: "oxc",
		tsc: {
			build: true,
		},
		tsconfig: "tsconfig.lib.json",
	},
	entry: ["src/index.ts", "!src/**/*.spec.ts"],
	fixedExtension: true,
	format: ["esm"],
	publint: true,
	target: ["node24"],
});
