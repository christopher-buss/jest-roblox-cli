import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "vitest";

type FixtureRecord = Record<
	string,
	((below: unknown) => Array<string>) | Array<string> | number | string
>;

type FixtureExport = Array<FixtureRecord> | FixtureRecord;

interface ImportFixture {
	readonly files: Record<string, string>;
	readonly packages?: Record<string, string>;
	readonly scripts: Record<string, FixtureExport>;
}

const TS_CONFIG_FILE = "widget.config.ts";

const formats: Array<[string, string, FixtureExport]> = [
	[
		TS_CONFIG_FILE,
		'export default { label: "ts", roots: ["src"] } satisfies object;',
		{ label: "ts", roots: ["src"] },
	],
	["widget.config.json", '{ "label": "json", "threshold": 3 }', { label: "json", threshold: 3 }],
	["widget.config.cjs", 'module.exports = { label: "cjs" };', { label: "cjs" }],
	["widget.config.cts", 'module.exports = { label: "cts" };', { label: "cts" }],
	["widget.config.mjs", 'export default { label: "mjs" };', { label: "mjs" }],
	["widget.config.mts", 'export default { label: "mts" };', { label: "mts" }],
	["widget.config.jsonc", '{ "label": "jsonc" } // comment', { label: "jsonc" }],
	["widget.config.json5", "{ label: 'json5', }", { label: "json5" }],
	["widget.config.yaml", "label: yaml", { label: "yaml" }],
	["widget.config.yml", "label: yml", { label: "yml" }],
	["widget.config.toml", 'label = "toml"', { label: "toml" }],
	[".config/widget.json", '{ "label": "folder" }', { label: "folder" }],
	[".config/widget.config.yaml", "label: folder-config", { label: "folder-config" }],
];

type OpenFixture = (
	fixture: ImportFixture,
	options?: { base: { roots: Array<string> } },
) => {
	readonly cwd: string;
	readonly loadAsync: () => Promise<undefined | { config: object; file: string }>;
	readonly loadListAsync: () => Promise<Array<{ config: object }> | undefined>;
};

export function describeConfigImportContract(name: string, open: OpenFixture): void {
	describe(name, () => {
		describeArrayImport(open);
		describeFormatCases(open);
		describeFunctionImport(open);
		describePackageResolution(open);
	});
}

function describeFormatCases(open: OpenFixture): void {
	it.for(formats)("should load %s", async ([file, contents, config], { expect }) => {
		expect.assertions(2);

		const { cwd, loadAsync } = open({
			files: { [file]: contents },
			scripts: { [file]: config },
		});

		const loaded = await loadAsync();

		expect(loaded?.file).toBe(path.join(cwd, file));
		expect(loaded?.config).toStrictEqual(config);
	});
}

function describePackageResolution(open: OpenFixture): void {
	it("should extend a file a package names", async ({ expect }) => {
		expect.assertions(1);

		const entry = "widget-preset/base.config.json";
		const preset = `node_modules/${entry}`;
		const { loadAsync } = open({
			files: {
				"node_modules/widget-preset/package.json": '{ "name": "widget-preset" }',
				[preset]: '{ "label": "preset" }',
				[TS_CONFIG_FILE]: 'export default { extends: "widget-preset/base.config.json" };',
			},
			packages: { [entry]: preset },
			scripts: {
				[preset]: { label: "preset" },
				[TS_CONFIG_FILE]: { extends: entry },
			},
		});

		await expect(loadAsync()).resolves.toMatchObject({
			config: { label: "preset" },
		});
	});
}

function describeFunctionImport(open: OpenFixture): void {
	it("should import a function value that receives the base layer", async ({ expect }) => {
		expect.assertions(1);

		const file = TS_CONFIG_FILE;
		const { loadAsync } = open(
			{
				files: {
					[file]: 'export default { roots: (below: Array<string>) => [...below, "mine"] };',
				},
				scripts: {
					[file]: {
						roots: (below) => {
							assert(
								Array.isArray(below) &&
									below.every((root) => typeof root === "string"),
							);
							return [...below, "mine"];
						},
					},
				},
			},
			{ base: { roots: ["default"] } },
		);

		await expect(loadAsync()).resolves.toMatchObject({
			config: { roots: ["default", "mine"] },
		});
	});
}

function describeArrayImport(open: OpenFixture): void {
	it("should import a TypeScript array export in order", async ({ expect }) => {
		expect.assertions(1);

		const file = TS_CONFIG_FILE;
		const { loadListAsync } = open({
			files: { [file]: 'export default [{ name: "one" }, { name: "two" }];' },
			scripts: { [file]: [{ name: "one" }, { name: "two" }] },
		});

		const loaded = await loadListAsync();

		expect(loaded?.map(({ config }) => config)).toStrictEqual([
			{ name: "one" },
			{ name: "two" },
		]);
	});
}
