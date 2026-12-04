import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import type { TestProjectInlineConfiguration, ViteUserConfig } from "vitest/config";
import { configDefaults, defaultExclude, defineConfig, mergeConfig } from "vitest/config";

import { QuotaSkipReporter } from "#test/setup/quota-skip-reporter.ts";
import { virtualModulesPlugin } from "./loaders/virtual-modules.mjs";
import { nodeFileSystem } from "./src/utils/file-system.ts";
import {
	NO_PROCESS_START_SETUP,
	sharedConfig,
	unitProject as sharedUnitProject,
} from "./vitest.shared.ts";
import { normalizeWindowsPath } from "./src/utils/normalize-windows-path.ts";

const luauPlugin = {
	name: "luau-raw",
	load(id: string) {
		if (id.endsWith(".lua")) {
			return "export default {};";
		}

		if (!id.endsWith(".luau")) {
			return;
		}

		const content = readFileSync(id, "utf-8");
		return `export default ${JSON.stringify(content)};`;
	},
};

const setupFiles = ["./test/setup/enable-colors.ts"];

const LIVE_DIRECTORY = "test/e2e/live";

const SANDBOX_EXCLUDE = ["**/.tmp", "**/.tmp/**"];

export const baseConfig: ViteUserConfig = { ...sharedConfig, environments: {} };

const requireFromConfig = createRequire(import.meta.url);

function readSourceEntry(packageJsonPath: string, subpath: string): string | undefined {
	const parsed = JSON.parse(readFileSync(packageJsonPath, "utf-8"));
	if (typeof parsed !== "object" || parsed === null || !("exports" in parsed)) {
		return undefined;
	}

	// eslint-disable-next-line dot-notation -- untyped root file; noPropertyAccessFromIndexSignature needs brackets
	const exportsField = parsed["exports"];
	if (
		typeof exportsField !== "object" ||
		exportsField === null ||
		Array.isArray(exportsField) ||
		!(subpath in exportsField)
	) {
		return undefined;
	}

	const subpathExport = exportsField[subpath];
	if (
		typeof subpathExport !== "object" ||
		subpathExport === null ||
		!("source" in subpathExport)
	) {
		return undefined;
	}

	// eslint-disable-next-line dot-notation -- untyped root file; noPropertyAccessFromIndexSignature needs brackets
	return typeof subpathExport["source"] === "string" ? subpathExport["source"] : undefined;
}

function readExportSubpaths(packageJsonPath: string): Array<string> {
	const parsed = JSON.parse(readFileSync(packageJsonPath, "utf-8"));
	if (typeof parsed !== "object" || parsed === null || !("exports" in parsed)) {
		return [];
	}

	// eslint-disable-next-line dot-notation -- untyped root file; noPropertyAccessFromIndexSignature needs brackets
	const exportsField = parsed["exports"];
	if (typeof exportsField !== "object" || exportsField === null) {
		return [];
	}

	return Object.keys(exportsField);
}

function escapeRegExp(text: string): string {
	return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
}

function wildcardAlias(specifier: string, replacement: string) {
	const [findBefore = "", findAfter = ""] = specifier.split("*");
	const [replaceBefore = "", replaceAfter = ""] = replacement.split("*");
	return {
		find: new RegExp(`^${escapeRegExp(findBefore)}(.+)${escapeRegExp(findAfter)}$`, "u"),
		replacement: `${replaceBefore}$1${replaceAfter}`,
	};
}

function aliasRank(find: RegExp | string): number {
	return typeof find === "string" ? find.length : Number.MAX_SAFE_INTEGER;
}

function sourceAliases(packageName: string) {
	const packageJsonPath = requireFromConfig.resolve(`${packageName}/package.json`);
	const aliases: Array<{ find: RegExp | string; replacement: string }> = [];
	for (const subpath of readExportSubpaths(packageJsonPath)) {
		const sourceEntry = readSourceEntry(packageJsonPath, subpath);
		if (sourceEntry === undefined) {
			continue;
		}

		const specifier = packageName + subpath.slice(1);
		const replacement = resolve(dirname(packageJsonPath), sourceEntry);
		aliases.push(
			specifier.includes("*")
				? wildcardAlias(specifier, replacement)
				: { find: specifier, replacement },
		);
	}

	if (aliases.length === 0) {
		throw new Error(`${packageName} must expose exports["."].source for Vitest tests`);
	}

	// Wildcards, then longest specifier first: Vite takes the first alias
	// whose `find` prefixes the import.
	return aliases.toSorted((left, right) => aliasRank(right.find) - aliasRank(left.find));
}

const workspaceSourceAliases = [
	{
		find: "@isentinel/jest-roblox/api",
		replacement: resolve(import.meta.dirname, "src/api.ts"),
	},
	...sourceAliases("@isentinel/config-loader"),
	...sourceAliases("@isentinel/luau-ast"),
	...sourceAliases("@isentinel/rojo-utils"),
	...sourceAliases("@isentinel/roblox-runner"),
];

function selfSourceEntry(): string {
	const sourceEntry = readSourceEntry(resolve(import.meta.dirname, "package.json"), ".");
	if (sourceEntry === undefined) {
		throw new Error('package.json must expose exports["."].source for integration tests');
	}

	return normalizeWindowsPath(resolve(import.meta.dirname, sourceEntry));
}

const JITI_SOURCE_ALIAS = JSON.stringify({ "@isentinel/jest-roblox": selfSourceEntry() });

export const sharedViteOptions = {
	plugins: [virtualModulesPlugin(), luauPlugin],
	resolve: {
		alias: workspaceSourceAliases,
	},
} satisfies TestProjectInlineConfiguration;

export const unitProject = {
	extends: true,
	test: {
		name: "unit",
		// `vitest bench` names this `unit (bench)`, which the `bench` script
		// filters on.
		benchmark: {
			include: ["test/bench/**/*.bench.ts"],
		},
		deps: sharedUnitProject.test.deps,
		env: {
			COLUMNS: "",
			GITHUB_ACTIONS: "",
			JEST_ROBLOX_OCALE_MAX_RETRIES: "",
			JEST_ROBLOX_OPEN_CLOUD_BASE_URL: "",
			JEST_ROBLOX_PLACE_ID: "",
			JEST_ROBLOX_STUDIO_DISCOVERY: "",
			JEST_ROBLOX_UNIVERSE_ID: "",
		},
		exclude: [
			"src/**/__fixtures__/**",
			"test/fixtures/**",
			"test/e2e/**",
			"test/integration/**",
			"test/luau/**",
		],
		include: [
			"src/**/*.spec.ts",
			"test/**/*.spec.ts",
			"scripts/**/*.spec.ts",
			"loaders/**/*.spec.ts",
		],
		provide: {
			installedFixtureRoot: resolve(import.meta.dirname, "test/e2e/fixtures/live-place"),
		},
		setupFiles: [...setupFiles, NO_PROCESS_START_SETUP],
	},
} satisfies TestProjectInlineConfiguration;

export default mergeConfig(
	baseConfig,
	defineConfig({
		...sharedViteOptions,
		test: {
			coverage: {
				exclude: [
					"src/**/*.spec.ts",
					"src/**/*.spec-d.ts",
					"src/**/*-types.ts",
					"src/**/*.d.ts",
					"src/**/__fixtures__/**",
					"bin/jest-roblox.js",
					"bin/sea-entry.ts",
					"scripts/stamp-plugin-version.run.ts",
				],
				include: [
					"src/**/*.ts",
					"scripts/sea-executable.ts",
					"scripts/stamp-plugin-version.ts",
					"loaders/*.mjs",
				],
			},
			projects: [
				{
					...unitProject,
					test: {
						...unitProject.test,
						maxWorkers: 4,
						sequence: {
							groupOrder: 1,
						},
					},
				},
				{
					extends: true,
					test: {
						name: "type",
						benchmark: {
							include: [],
						},
						include: [],
						setupFiles,
						typecheck: {
							build: true,
							checker: "tsrs",
							enabled: true,
							include: ["src/**/*.spec-d.ts", "loaders/**/*.spec-d.ts"],
							only: true,
							tsconfig: "./tsconfig.spec.json",
						},
					},
				},
				{
					extends: true,
					test: {
						name: "integration",
						benchmark: {
							include: [],
						},
						env: {
							GITHUB_ACTIONS: "",
							JEST_ROBLOX_LUTE_PATH: "",
							JITI_ALIAS: JITI_SOURCE_ALIAS,
						},
						include: ["test/integration/**/*.spec.ts"],
						setupFiles,
						testTimeout: 15_000,
					},
				},
				{
					extends: true,
					test: {
						name: "luau",
						benchmark: {
							include: [],
						},
						include: ["test/luau/**/*.spec.ts"],
						setupFiles,
						testTimeout: 30_000,
					},
				},
				{
					extends: true,
					test: {
						name: "e2e",
						// Empty: benchmarks belong to the `unit` project.
						benchmark: {
							include: [],
						},
						// Blank the live flag: CI exports it with the
						// credentials, so a misfiled live spec would reach the
						// real wire from here.
						env: {
							JEST_ROBLOX_LIVE: "",
						},
						exclude: [
							...defaultExclude,
							...SANDBOX_EXCLUDE,
							`${LIVE_DIRECTORY}/**`,
							"test/e2e/fixtures/**",
						],
						globalSetup: ["./test/helpers/e2e/global-setup.ts"],
						hookTimeout: 30_000,
						include: ["test/e2e/**/*.spec.ts"],
						setupFiles,
						testTimeout: 60_000,
					},
				},
				{
					extends: true,
					test: {
						name: "live",
						// Empty: the `bench` script names `unit (bench)` to skip
						// this setup.
						benchmark: {
							include: [],
						},
						include: [`${LIVE_DIRECTORY}/**/*.spec.ts`],
						pool: "forks",
						retry: 0,
						setupFiles,
						testTimeout: 120_000,
					},
				},
			],
			reporters: [...configDefaults.reporters, new QuotaSkipReporter(nodeFileSystem)],
		},
	}),
);
