import type { OxlintConfig } from "oxlint";

import { standaloneOxlint } from "./oxlint.shared.ts";

const config: OxlintConfig = {
	...(await standaloneOxlint(
		{
			name: "tools/jest-roblox-cli",
			antiSlop: false,
			configDirectory: import.meta.dirname,
			ignores: [
				"!**/coverage",
				"coverage/",
				"**/__fixtures__/**/*",
				"**/fixtures/**/*",
				"**/out-tsc/**/*",
				"docs/**/*",
				".standalone/**/*",
				"plans/**/*",
				"reference/**/*",
				"reports/mutation/**/*",
				"reports/stryker-incremental.json",
				"spike/**/*",
			],
			jsdoc: true,
			test: {
				vitest: {
					extended: true,
					typecheck: true,
				},
			},
			type: "package",
			unicorn: {
				nameReplacements: { configuration: false, expr: false, stmt: false, stmts: false },
			},
		},
		{
			name: "project/e2e",
			files: ["test/e2e/**/*"],
			rules: {
				"vitest/max-expects": "off",
			},
		},
		{
			name: "project/e2e-global-setup",
			files: ["test/helpers/e2e/global-setup.ts"],
			rules: {
				"import/no-default-export": "off",
			},
		},
	)),
	options: {
		typeAware: true,
		typeCheck: false,
	},
};

export default config;
