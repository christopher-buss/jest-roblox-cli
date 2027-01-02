import { execFileSync } from "node:child_process";
import fs, { readFileSync } from "node:fs";
import process from "node:process";
import { defineConfig, type ExportsOptions } from "tsdown";

import { virtualModulesPlugin } from "./loaders/virtual-modules.mjs";
import { resolveSeaExecutable } from "./scripts/sea-executable.ts";

function luauRawPlugin() {
	return {
		name: "luau-raw",
		load(id: string) {
			if (!id.endsWith(".luau")) {
				return;
			}

			const content = readFileSync(id, "utf-8");
			return `export default ${JSON.stringify(content)};`;
		},
	};
}

const ENTRY_NAMES = ["index", "api", "cli"];

// cspell:disable-next-line
const SEA_STUB_MODULES = new Set(["@typescript/native", "giget", "koffi", "oxc-parser"]);

type ExportsMap = Parameters<
	Extract<NonNullable<ExportsOptions["customExports"]>, (...args: never) => void>
>[0];

function seaStubPlugin() {
	return {
		name: "sea-stub",
		load(id: string) {
			if (!id.startsWith("\0sea-stub:")) {
				return;
			}

			return "module.exports = {};";
		},
		resolveId(id: string) {
			if (!SEA_STUB_MODULES.has(id)) {
				return;
			}

			return { id: `\0sea-stub:${id}`, external: false };
		},
	};
}

function sortExports(exportsMap: ExportsMap): ExportsMap {
	const collator = new Intl.Collator();
	const sorted = Object.entries(exportsMap).toSorted(([a], [b]) => {
		if (a === ".") {
			return -1;
		}

		if (b === ".") {
			return 1;
		}

		return collator.compare(a, b);
	});
	return Object.fromEntries(sorted);
}

function sourceExports(names: ReadonlyArray<string>): Record<string, Record<string, string>> {
	return Object.fromEntries(
		names.map((name) => {
			const source = `./src/${name}.ts`;
			const conditions = Object.fromEntries([
				["source", source],
				["default", source],
			]);
			return [name === "index" ? "." : `./${name}`, conditions];
		}),
	);
}

function customizeExports(
	exportsMap: ExportsMap,
	{ isPublish }: { isPublish: boolean },
): ExportsMap {
	return sortExports({
		...exportsMap,
		...(isPublish ? {} : { ...sourceExports(ENTRY_NAMES), "./config": "./src/config.ts" }),
		"./loader": "./loaders/luau-raw.mjs",
	});
}

export default defineConfig([
	{
		clean: true,
		deps: {
			alwaysBundle: ["@isentinel/luau-ast"],
			neverBundle: [
				"@bedrock-rbx/ocale",
				"arktype",
				"istanbul-lib-coverage",
				"istanbul-lib-report",
				"istanbul-reports",
				"jiti",
				"typescript",
				"ws",
			],
			onlyBundle: ["@rbxts/jest", "remeda", "type-fest"],
		},
		dts: {
			tsc: {
				build: true,
			},
			tsconfig: "tsconfig.lib.json",
		},
		entry: [...ENTRY_NAMES.map((name) => `src/${name}.ts`), "!src/**/*.spec.ts"],
		exports: {
			customExports: customizeExports,
			devExports: "source",
			inlinedDependencies: false,
		},
		fixedExtension: true,
		format: ["esm"],
		plugins: [virtualModulesPlugin(), luauRawPlugin()],
		publint: true,
		shims: true,
		target: ["node24"],
		unbundle: false,
	},
	{
		deps: {
			alwaysBundle: [/.*/],
		},
		entry: ["bin/sea-entry.ts"],
		exe: {
			fileName: "jest-roblox",
			outDir: "dist/sea",
			seaConfig: {
				disableExperimentalSEAWarning: true,
				executable: resolveSeaExecutable({
					cacheDirectory: "node_modules/.cache/jest-roblox-sea",
					execPath: process.execPath,
					fileSystem: fs,
					platform: process.platform,
					strip: (file) => {
						execFileSync("strip", [file], { timeout: 30_000, windowsHide: true });
					},
					version: process.version,
				}),
				useCodeCache: true,
			},
		},
		format: ["cjs"],
		outDir: "dist/sea",
		plugins: [virtualModulesPlugin(), seaStubPlugin(), luauRawPlugin()],
		shims: true,
		target: ["node25"],
	},
]);
