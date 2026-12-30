import { isentinel } from "@isentinel/eslint-config";

const SOURCE_FILES = ["src/**/*.ts"];

export default isentinel(
	{
		name: "packages/roblox-runner",
		antiSlop: true,
		jsdoc: true,
		namedConfigs: true,
		naming: true,
		oxlint: "native",
		projectStructure: {
			files: SOURCE_FILES,
			ignores: [
				"src/**/*.spec.ts",
				"src/**/*.spec-d.ts",
				"src/**/*.d.ts",
				"src/**/*-types.ts",
			],
			projectRoot: import.meta.dirname,
			structureRoot: "src",
		},
		roblox: false,
		rules: {
			"flawless/max-files-per-directory": ["error", { max: 7 }],
			"flawless/no-conditional-empty-object-spread": "off",
			"flawless/no-known-value-widening": "off",
			"flawless/no-redundant-type-annotation": "off",
			"flawless/no-shared-mocks": "off",
			"flawless/no-unknown-parameters": "off",
			"flawless/no-unknown-returns": "off",
			"flawless/no-unsafe-dictionary-type": "off",
			"flawless/prefer-mock-throw": "off",
			"flawless/prefer-vitest-local-context": "off",
			"package-json/restrict-private-properties": "off",
		},
		test: {
			vitest: {
				extended: true,
				overrides: {
					"flawless/no-shared-test-state": "error",
				},
				typecheck: true,
			},
		},
		type: "package",
		typescript: {
			parserOptionsTypeAware: {
				projectService: true,
			},
		},
	},
	{
		name: "project/src-max-params",
		files: SOURCE_FILES,
		rules: {
			"better-max-params/better-max-params": ["error", { func: 2 }],
		},
	},
);
