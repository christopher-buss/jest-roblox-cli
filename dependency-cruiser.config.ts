import type { IForbiddenRuleType } from "dependency-cruiser";
import path from "node:path";

import { createConfig } from "./dependency-cruiser.shared.ts";

const PROJECT_ROOT = "";
const SOURCE_ROOT = path.posix.join(PROJECT_ROOT, "src");
const TEST_ROOT = path.posix.join(PROJECT_ROOT, "test");
const SOURCE_ROOTS = [
	SOURCE_ROOT,
	...["scripts", "loaders", "bin"].map((root) => path.posix.join(PROJECT_ROOT, root)),
];
const PRODUCTION = `^(?:${SOURCE_ROOTS.map((root) => RegExp.escape(root)).join("|")})/`;
const SOURCE = `^${SOURCE_ROOT}/`;
const NOT_SPEC = "[.]spec(?:-d)?[.]ts$";
const ENTRY_POINTS = `^${SOURCE_ROOT}/(?:api|cli|index)[.]ts$`;
const RUN_ORCHESTRATION = `^${SOURCE_ROOT}/(?:(?:artifacts|cli|run|workspace)/|executor/executor[.]ts$|(?:api|cli|index)[.]ts$)`;
const OUTPUT_LAYER = `^${SOURCE_ROOT}/output/`;
const ORCHESTRATION = `^${SOURCE_ROOT}/(?:backends|staging)/|${RUN_ORCHESTRATION}`;
const LEAF_FOLDERS = "errors|file-system|paths|process|test-files";
const E2E_ROOT = path.posix.join(TEST_ROOT, "e2e");
const PUBLISHED_INTERFACE = [
	ENTRY_POINTS,
	`^${RegExp.escape(PROJECT_ROOT)}/(?:bin/|loaders/luau-raw[.]mjs$)`,
];
const E2E_PRIVATE_IMPORT_RETROFITS = [
	"e2e/api/directory-access.spec.ts",
	"e2e/api/runner-plugin.spec.ts",
	"e2e/workspace/synthesizer-rojo-build.spec.ts",
	"helpers/e2e/coverage-run.ts",
].map((file) => `^${RegExp.escape(path.posix.join(TEST_ROOT, file))}$`);
const ERROR_CLASS_MODULES = [
	"src/backends/studio/not-found-error.ts",
	"src/config/errors.ts",
	"src/jest-output/luau-script-error.ts",
	"src/errors/infrastructure-failure.ts",
].map((file) => `^${RegExp.escape(path.posix.join(PROJECT_ROOT, file))}$`);

const PROTOCOL_MODULES = `^${SOURCE_ROOT}/protocol/(?!.*[.]spec[.]ts$)`;

const RUN_PIPELINE_TYPES = `^${SOURCE_ROOT}/run/(?:pipeline/pipeline|seams)[.]ts$`;
const LAZY_BACKEND_MODULES = ["src/backends/r-engine/r-engine.ts"].map(
	(file) => `^${RegExp.escape(path.posix.join(PROJECT_ROOT, file))}$`,
);

const RUN_SEAM_MODULES = ["src/run/pipeline/pipeline.ts", "src/run/seams.ts"].map(
	(file) => `^${RegExp.escape(path.posix.join(PROJECT_ROOT, file))}$`,
);

const CONFIG_SCHEMA_MODULES = [
	"src/config/load/config-validation.ts",
	"scripts/luau-config-types.ts",
].map((file) => `^${RegExp.escape(path.posix.join(PROJECT_ROOT, file))}$`);
const STUDIO_UPDATE_MODULES = [`^${SOURCE_ROOT}/backends/studio/hidden/macos-update[.]ts$`];

const RUN_REPORT_MODULES = ["src/output/output.ts", "src/run/seams.ts"].map(
	(file) => `^${RegExp.escape(path.posix.join(PROJECT_ROOT, file))}$`,
);

const OPTION_REGISTRY_MODULES = [
	"src/config/options/options.ts",
	"src/config/options/option-row.ts",
].map((file) => `^${RegExp.escape(path.posix.join(PROJECT_ROOT, file))}$`);

function onlySeamImports(name: string, module: string, seam: string): IForbiddenRuleType {
	return {
		name,
		from: {
			path: PRODUCTION,
			pathNot: [`^${RegExp.escape(seam)}$`, NOT_SPEC],
		},
		severity: "error",
		to: {
			dependencyTypesNot: ["type-only"],
			path: module,
		},
	};
}

const ARCHITECTURE_RULES = [
	{
		name: "entry-points-are-not-imported-by-source",
		comment: "The artifacts entry extends the root entry, so it alone may import it.",
		from: {
			path: SOURCE,
			pathNot: [NOT_SPEC, `^${SOURCE_ROOT}/api[.]ts$`],
		},
		severity: "error",
		to: {
			path: ENTRY_POINTS,
		},
	},
	{
		name: "output-does-not-import-orchestration",
		comment: "The run hands output a finished result; output reads nothing of how it ran.",
		from: {
			path: OUTPUT_LAYER,
			pathNot: NOT_SPEC,
		},
		severity: "error",
		to: {
			path: ORCHESTRATION,
		},
	},
	{
		name: "host-time-and-config-do-not-import-backends",
		from: {
			path: `^${SOURCE_ROOT}/(?:host-time|config)/`,
			pathNot: NOT_SPEC,
		},
		severity: "error",
		to: {
			path: `^${SOURCE_ROOT}/backends/`,
		},
	},
	{
		name: "leaf-folders-import-only-leaf-modules",
		from: {
			path: `^${SOURCE_ROOT}/(?:${LEAF_FOLDERS})/`,
			pathNot: NOT_SPEC,
		},
		severity: "error",
		to: {
			dependencyTypesNot: ["type-only"],
			path: SOURCE,
			pathNot: `^${SOURCE_ROOT}/(?:protocol|terminal|${LEAF_FOLDERS})/`,
		},
	},
	{
		name: "protocol-is-a-leaf",
		from: {
			path: `^${SOURCE_ROOT}/protocol/`,
			pathNot: NOT_SPEC,
		},
		severity: "error",
		to: {
			path: SOURCE,
			pathNot: `^${SOURCE_ROOT}/protocol/`,
		},
	},
	{
		name: "workspace-layout-does-not-import-run-pipeline",
		comment: "The workspace layout sees the run only through the pipeline's types.",
		from: {
			path: `^${SOURCE_ROOT}/workspace/`,
			pathNot: NOT_SPEC,
		},
		severity: "error",
		to: {
			path: `^${SOURCE_ROOT}/run/`,
			pathNot: RUN_PIPELINE_TYPES,
		},
	},
	{
		name: "workspace-layout-imports-only-run-pipeline-types",
		from: {
			path: `^${SOURCE_ROOT}/workspace/`,
			pathNot: NOT_SPEC,
		},
		severity: "error",
		to: {
			dependencyTypesNot: ["type-only"],
			path: RUN_PIPELINE_TYPES,
		},
	},
	{
		name: "e2e-imports-only-package-interface",
		comment:
			"E2E reaches production through the published entries and the wire constants; each retrofit reaches a unit no entry can isolate.",
		from: {
			path: [E2E_ROOT, path.posix.join(TEST_ROOT, "helpers/e2e")].map(
				(root) => `^${RegExp.escape(root)}/`,
			),
			pathNot: E2E_PRIVATE_IMPORT_RETROFITS,
		},
		severity: "error",
		to: {
			path: PRODUCTION,
			pathNot: [...PUBLISHED_INTERFACE, PROTOCOL_MODULES],
		},
	},
	{
		name: "luau-tier-imports-no-production",
		comment:
			"Luau harness specs drive Luau modules in lute; TypeScript production is not theirs.",
		from: {
			path: ["luau", "helpers/luau"].map(
				(root) => `^${RegExp.escape(path.posix.join(TEST_ROOT, root))}/`,
			),
		},
		severity: "error",
		to: {
			path: PRODUCTION,
		},
	},
	{
		name: "config-entry-reaches-only-config-types",
		comment:
			"Each config file that imports this entry puts every file it reaches in the lint and typecheck of its package.",
		from: {
			path: `^${SOURCE_ROOT}/config[.]ts$`,
		},
		severity: "error",
		to: {
			path: [SOURCE, "^packages/"],
			pathNot: `^${SOURCE_ROOT}/(?:config|protocol|studio-host|studio-sign-in)/`,
			reachable: true,
		},
	},
	onlySeamImports(
		"only-child-process-seam-spawns",
		"^(?:node:)?child_process$",
		`${SOURCE_ROOT}/process/child-process.ts`,
	),
	onlySeamImports(
		"only-web-socket-factory-imports-ws",
		"(?:^|/)node_modules/ws/",
		`${SOURCE_ROOT}/backends/studio/plugin/web-socket-server-factory.ts`,
	),
] satisfies ReadonlyArray<IForbiddenRuleType>;

export default createConfig({
	allowedImports: {
		"integration-imports-only-package-interface": {
			comment:
				"The configuration reference check reads the option registry it documents, and the Luau config type checks the schema they mirror and the renderer of the committed types. The plugin checks read the wire constants the plugin must match. A backend check swaps the child process seam for a fake executable and reports the run as the CLI prints it. The Studio update model test drives the macOS launch follower alone, because the package interface needs a place build and a result socket.",
			targets: [
				OPTION_REGISTRY_MODULES,
				CONFIG_SCHEMA_MODULES,
				PROTOCOL_MODULES,
				RUN_REPORT_MODULES,
				STUDIO_UPDATE_MODULES,
			].flat(),
		},
		"neutral-fixtures-contain-no-production-access": {
			comment: "The shared resolved config helper clones the published default config.",
			targets: [`^${SOURCE_ROOT}/api[.]ts$`],
		},
		"unit-spec-imports-only-sibling": {
			comment:
				"Error classes are value-imported by unit specs: instanceof dispatch needs a real instance, and the modules hold no behavior. The help spec reads the option registry the help lists. Layout and stage specs drive the real pipeline over the real seams record. Protocol modules hold wire names and constants, so a fake speaks the real wire. The local-backend spec imports the lazily loaded backends so they load at collection and no test's time holds a module load.",
			targets: [
				ERROR_CLASS_MODULES,
				LAZY_BACKEND_MODULES,
				OPTION_REGISTRY_MODULES,
				PROTOCOL_MODULES,
				RUN_SEAM_MODULES,
			].flat(),
		},
	},
	ambientModules: [
		"@oxc-project/types",
		"virtual:istanbul-html-assets",
		"virtual:jest-patches",
		"virtual:runner-plugin-sources",
	],
	exclude: [`^${RegExp.escape(E2E_ROOT)}/fixtures/`],
	fileSystemSeam: [
		"src/file-system/file-system.ts",
		"bin/jest-roblox.js",
		"loaders/istanbul-html-assets.mjs",
		"loaders/jest-patches.mjs",
		"loaders/luau-raw.mjs",
		"loaders/runner-plugin-sources.mjs",
	].map((seam) => path.posix.join(PROJECT_ROOT, seam)),
	projectRoot: PROJECT_ROOT,
	rules: ARCHITECTURE_RULES,
	sourceRoots: SOURCE_ROOTS,
	testRoot: TEST_ROOT,
	tsConfig: path.join(import.meta.dirname, "tsconfig.json"),
	unitHelperRoots: ["helpers/unit", "setup"].map((root) => path.posix.join(TEST_ROOT, root)),
});
