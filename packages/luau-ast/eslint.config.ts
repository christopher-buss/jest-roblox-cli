import { GLOB_SRC, isentinel } from "@isentinel/eslint-config";

const SOURCE_FILES = ["src/**/*.ts"];

export default isentinel(
	{
		name: "packages/luau-ast",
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
			"flawless/no-redundant-type-annotation": "off",
			"flawless/no-shared-mocks": "off",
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
		unicorn: {
			nameReplacements: {
				expr: false,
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
	{
		name: "project/generated-wasm-module",
		ignores: ["src/wasm/compiler-embedded.ts", "src/wasm/parser-embedded.ts"],
	},
	{
		name: "project/comment-length",
		files: [GLOB_SRC],
		rules: {
			"comment-length/limit-single-line-comments": [
				"error",
				{
					maxLength: 82,
					semanticComments: [
						"oxlint-disable",
						"oxlint-enable",
						"Stryker disable",
						"Stryker restore",
					],
					tabSize: 4,
				},
			],
		},
	},
);
