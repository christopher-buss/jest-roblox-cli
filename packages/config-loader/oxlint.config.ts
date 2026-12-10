import { standaloneOxlint } from "../../oxlint.shared.ts";

export default standaloneOxlint({
	name: "packages/config-loader",
	antiSlop: true,
	configDirectory: import.meta.dirname,
	ignores: ["**/out-tsc/**/*"],
	jsdoc: true,
	test: {
		vitest: {
			extended: true,
			typecheck: true,
		},
	},
	type: "package",
});
