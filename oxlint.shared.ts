import { GLOB_DTS, GLOB_TESTS } from "@isentinel/eslint-config";
import {
	isentinel,
	type OxlintConfig,
	type OxlintFactoryOptions,
	type OxlintOverride,
	type TypedOxlintConfigItem,
} from "@isentinel/eslint-config/oxlint";

const OXLINT_OVERRIDES: Array<OxlintOverride> = [
	{
		files: ["**/*"],
		rules: {
			"import/consistent-type-specifier-style": "off",
			"no-empty": ["error", { allowEmptyCatch: false }],
			"oxc/no-map-spread": "off",
			"typescript/no-empty-object-type": ["error", { allowInterfaces: "always" }],
		},
	},
	{
		files: ["**/*.config.ts", "**/*.config.mts", "**/*.shared.ts"],
		rules: {
			"max-lines": "off",
		},
	},
	{
		files: [...GLOB_TESTS],
		plugins: ["vitest"],
		rules: {
			"vitest/require-top-level-describe": ["error", {}],
		},
	},
	{
		files: [GLOB_DTS],
		rules: {
			"import/no-unassigned-import": [
				"error",
				{ allow: ["@isentinel/dev-vitest-utils/jest-extended", "jest-extended", "vitest"] },
			],
		},
	},
];

export async function standaloneOxlint(
	options: OxlintFactoryOptions,
	...userConfigs: Array<TypedOxlintConfigItem>
): Promise<OxlintConfig> {
	const { options: _rootOnly, ...config } = await isentinel(
		{ jsPlugins: false, roblox: false, ...options },
		...userConfigs,
	);

	return {
		...config,
		overrides: [...(config.overrides ?? []), ...OXLINT_OVERRIDES],
	};
}
