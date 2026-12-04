import {
	type ConfigSource,
	loadConfigAsync,
	loadConfigListAsync,
	mergeLayers,
} from "@isentinel/config-loader";

import { type } from "arktype";
import path from "node:path";
import { describe, it } from "vitest";

import { fixture } from "#test/helpers/integration/fixture.ts";
import { LUTE_BINARY } from "#test/helpers/integration/lute.ts";

const schema = type({
	"label?": "string",
	"name?": "string",
	"options?": { "depth?": "number", "tags?": "string[]" },
	"projects?": type({ "name": "string", "options?": { "depth?": "number" } }).array(),
	"roots?": "string[]",
	"threshold?": "number",
}).onUndeclaredKey("reject");

const source = {
	name: "widget",
	luteVariable: "WIDGET_LUTE_PATH",
	schema,
} satisfies ConfigSource<typeof schema.infer>;

describe(loadConfigAsync, () => {
	it("should find nothing in a folder without a config file", async ({ expect }) => {
		expect.assertions(1);

		await expect(loadConfigAsync(source, { cwd: fixture({}) })).resolves.toBeUndefined();
	});

	it("should load a .ts config", async ({ expect }) => {
		expect.assertions(2);

		const cwd = fixture({
			"widget.config.ts": 'export default { label: "ts", roots: ["src"] } satisfies object;',
		});

		const loaded = await loadConfigAsync(source, { cwd });

		expect(loaded!.config).toStrictEqual({ label: "ts", roots: ["src"] });
		expect(loaded!.file).toBe(path.join(cwd, "widget.config.ts"));
	});

	it("should load a .json config", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({ "widget.config.json": '{ "label": "json", "threshold": 3 }' });

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { label: "json", threshold: 3 },
		});
	});

	it.for<[string, string]>([
		["widget.config.cjs", 'module.exports = { label: "cjs" };'],
		["widget.config.cts", 'module.exports = { label: "cts" };'],
		["widget.config.mjs", 'export default { label: "mjs" };'],
		["widget.config.mts", 'export default { label: "mts" };'],
		["widget.config.jsonc", '{ "label": "jsonc" } // comment'],
		["widget.config.json5", "{ label: 'json5', }"],
		["widget.config.yaml", "label: yaml"],
		["widget.config.yml", "label: yml"],
		["widget.config.toml", 'label = "toml"'],
		[".config/widget.json", '{ "label": "folder" }'],
		[".config/widget.config.yaml", "label: folder-config"],
	])("should load %s", async ([fileName, contents], { expect }) => {
		expect.assertions(2);

		const cwd = fixture({ [fileName]: contents });

		const loaded = await loadConfigAsync(source, { cwd });

		expect(loaded!.file).toBe(path.join(cwd, fileName));
		expect(loaded!.config).toHaveProperty("label");
	});

	it("should refuse a config file at the root and one in .config", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			".config/widget.ts": "export default {};",
			"widget.config.json": "{}",
		});

		await expect(loadConfigAsync(source, { cwd })).rejects.toThrow(
			/\.config.widget\.ts, widget\.config\.json/su,
		);
	});

	it("should load an explicit config file named without its extension", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({ "configs/custom.yaml": "threshold: 4" });

		await expect(
			loadConfigAsync(source, { configFile: "configs/custom", cwd }),
		).resolves.toMatchObject({ config: { threshold: 4 } });
	});

	it("should extend a folder's config file and a path without its extension", async ({
		expect,
	}) => {
		expect.assertions(1);

		const cwd = fixture({
			"base/widget.config.toml": 'label = "folder"\nthreshold = 1',
			"shared.json5": "{ roots: ['shared'] }",
			"widget.config.ts": 'export default { extends: ["./base", "./shared"] };',
		});

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { label: "folder", roots: ["shared"], threshold: 1 },
		});
	});

	it("should read a .luau config that holds only literals", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.luau":
				'return { label = "luau", options = { depth = 2 }, roots = { "lib" } }',
		});

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { label: "luau", options: { depth: 2 }, roots: ["lib"] },
		});
	});

	it("should run a .luau config with a require in lute", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"shared.luau": 'return { roots = { "a", "b" } }',
			"widget.config.luau":
				'local shared = require("./shared")\nreturn { roots = shared.roots }',
		});

		await expect(
			loadConfigAsync(source, { cwd, environment: { WIDGET_LUTE_PATH: LUTE_BINARY } }),
		).resolves.toMatchObject({ config: { roots: ["a", "b"] } });
	});

	it("should read an empty Luau table as a list only where the schema wants a list", async ({
		expect,
	}) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.luau": "return { options = { tags = {} }, roots = {} }",
		});

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { options: { tags: [] }, roots: [] },
		});
	});

	it("should keep an empty Luau table as an object where the schema wants an object", async ({
		expect,
	}) => {
		expect.assertions(1);

		const cwd = fixture({ "widget.config.luau": "return { options = {} }" });

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { options: {} },
		});
	});

	it("should refuse two config files in one folder", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.luau": "return {}",
			"widget.config.ts": "export default {};",
		});

		await expect(loadConfigAsync(source, { cwd })).rejects.toThrow(
			/widget\.config\.luau.*widget\.config\.ts/su,
		);
	});

	it("should load an explicit config file", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({ "configs/custom.ts": "export default { threshold: 9 };" });

		await expect(
			loadConfigAsync(source, { configFile: "configs/custom.ts", cwd }),
		).resolves.toMatchObject({ config: { threshold: 9 } });
	});

	it("should name an explicit config file that does not exist", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(source, { configFile: "missing.config.ts", cwd: fixture({}) }),
		).rejects.toThrow(/Config file not found: .*missing\.config\.ts/u);
	});

	it("should merge an extends chain with the extending file last", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"base/middle.config.json": '{ "extends": "./root.config.luau", "threshold": 2 }',
			"base/root.config.luau":
				'return { label = "root", roots = { "a", "b" }, threshold = 1 }',
			"widget.config.ts":
				'export default { extends: "./base/middle.config.json", roots: ["c"] };',
		});

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { label: "root", roots: ["c", "a", "b"], threshold: 2 },
		});
	});

	it("should let the first extends entry win over a later one", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"a.config.ts": 'export default { label: "a", threshold: 1 };',
			"b.config.ts": 'export default { label: "b" };',
			"widget.config.ts": 'export default { extends: ["./a.config.ts", "./b.config.ts"] };',
		});

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { label: "a", threshold: 1 },
		});
	});

	it("should merge nested objects key by key", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"base.config.ts": 'export default { options: { depth: 1, tags: ["x"] } };',
			"widget.config.ts":
				'export default { extends: "./base.config.ts", options: { depth: 4 } };',
		});

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { options: { depth: 4, tags: ["x"] } },
		});
	});

	it("should refuse an extends cycle", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"loop.config.ts": 'export default { extends: "./widget.config.ts" };',
			"widget.config.ts": 'export default { extends: "./loop.config.ts" };',
		});

		await expect(loadConfigAsync(source, { cwd })).rejects.toThrow(
			/Circular extends.*widget\.config\.ts -> .*loop\.config\.ts -> .*widget\.config\.ts/u,
		);
	});

	it("should name an extends target that does not exist", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.ts": 'export default { extends: "./gone.config.ts" };',
		});

		await expect(loadConfigAsync(source, { cwd })).rejects.toThrow(
			/Failed to resolve extends "\.\/gone\.config\.ts"/u,
		);
	});

	it("should hand a function value the layer below it", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"base.config.luau": 'return { roots = { "base" } }',
			"widget.config.ts":
				'export default { extends: "./base.config.luau", roots: (below: Array<string>) => [...below, "mine"] };',
		});

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { roots: ["base", "mine"] },
		});
	});

	it("should let a function value remove an item the files and base hold", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"base.config.yaml": "roots: [base, drop]",
			"widget.config.ts":
				'export default { extends: "./base.config.yaml", roots: (below: Array<string>) => below.filter((root) => root !== "drop") };',
		});

		await expect(
			loadConfigAsync(
				{ ...source, joinsBase: [["roots"]] },
				{ base: { roots: ["default", "drop"] }, cwd },
			),
		).resolves.toMatchObject({ config: { roots: ["base", "default"] } });
	});

	it("should hand a function value in the lowest file the request's base", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.ts":
				'export default { roots: (below: Array<string>) => [...below, "mine"] };',
		});

		await expect(
			loadConfigAsync(source, { base: { roots: ["default"] }, cwd }),
		).resolves.toMatchObject({ config: { roots: ["default", "mine"] } });
	});

	it("should validate each file with the schema and name the file", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"base.config.json": '{ "threshold": "high" }',
			"widget.config.ts": 'export default { extends: "./base.config.json" };',
		});

		await expect(loadConfigAsync(source, { cwd })).rejects.toThrow(
			/Invalid config in .*base\.config\.json: threshold must be a number/u,
		);
	});

	it("should refuse a value a config cannot hold", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({ "widget.config.ts": 'export default { label: Symbol("label") };' });

		await expect(loadConfigAsync(source, { cwd })).rejects.toThrow(
			/widget\.config\.ts exports a value a config cannot hold/u,
		);
	});

	it("should extend a file a package names", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"node_modules/widget-preset/base.config.json": '{ "label": "preset" }',
			"node_modules/widget-preset/package.json": '{ "name": "widget-preset" }',
			"widget.config.ts": 'export default { extends: "widget-preset/base.config.json" };',
		});

		await expect(loadConfigAsync(source, { cwd })).resolves.toMatchObject({
			config: { label: "preset" },
		});
	});

	it("should refuse an array export unless the tool opts in", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({ "widget.config.ts": 'export default [{ label: "one" }];' });

		await expect(loadConfigAsync(source, { cwd })).rejects.toThrow(
			/exports an array of configs/u,
		);
	});

	it("should run each prepare hook on a file's raw layer", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({ "widget.config.ts": "export default { legacy: true };" });

		await expect(
			loadConfigAsync(
				{
					...source,
					prepare: (layer) => {
						throw new Error(`refused ${Object.keys(layer).join(", ")}`);
					},
				},
				{ cwd },
			),
		).rejects.toThrow("refused legacy");
	});

	it("should take lute from the tool's variable before LUTE_PATH", async ({ expect }) => {
		expect.assertions(2);

		const cwd = fixture({
			"widget.config.luau": "local value = 1 + 1\nreturn { threshold = value }",
		});
		const missing = path.join(cwd, "no-lute");

		await expect(
			loadConfigAsync(source, {
				cwd,
				environment: { LUTE_PATH: LUTE_BINARY, WIDGET_LUTE_PATH: missing },
			}),
		).rejects.toThrow(`"${missing}" was not found`);
		await expect(
			loadConfigAsync(source, {
				cwd,
				environment: { LUTE_PATH: missing, WIDGET_LUTE_PATH: LUTE_BINARY },
			}),
		).resolves.toMatchObject({ config: { threshold: 2 } });
	});
});

describe("luau function values", () => {
	const environment = { WIDGET_LUTE_PATH: LUTE_BINARY };

	it("should let a Luau function remove an item the files and base hold", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"base.config.yaml": "roots: [base, drop]",
			"widget.config.luau": [
				"return {",
				'\textends = "./base.config.yaml",',
				"\troots = function(below)",
				"\t\tlocal kept = {}",
				"\t\tfor _, root in below do",
				'\t\t\tif root ~= "drop" then',
				"\t\t\t\ttable.insert(kept, root)",
				"\t\t\tend",
				"\t\tend",
				"\t\treturn kept",
				"\tend,",
				"}",
			].join("\n"),
		});

		await expect(
			loadConfigAsync(
				{ ...source, joinsBase: [["roots"]] },
				{ base: { roots: ["default"] }, cwd, environment },
			),
		).resolves.toMatchObject({ config: { roots: ["base", "default"] } });
	});

	it("should let a Luau function return the records it received", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"base.config.yaml": "projects: [{ name: keep, options: { depth: 1 } }, { name: drop }]",
			"widget.config.luau": [
				"return {",
				'\textends = "./base.config.yaml",',
				"\tprojects = function(below)",
				"\t\tlocal kept = {}",
				"\t\tfor _, project in below do",
				'\t\t\tif project.name ~= "drop" then',
				"\t\t\t\ttable.insert(kept, project)",
				"\t\t\tend",
				"\t\tend",
				"\t\treturn kept",
				"\tend,",
				"}",
			].join("\n"),
		});

		await expect(loadConfigAsync(source, { cwd, environment })).resolves.toMatchObject({
			config: { projects: [{ name: "keep", options: { depth: 1 } }] },
		});
	});

	it("should call a nested Luau function and read an empty result as the schema says", async ({
		expect,
	}) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.luau":
				"return { options = { depth = function(below) return below + 1 end, tags = function() return {} end } }",
		});

		await expect(
			loadConfigAsync(source, { base: { options: { depth: 1 } }, cwd, environment }),
		).resolves.toMatchObject({ config: { options: { depth: 2, tags: [] } } });
	});

	it("should call the Luau functions of each array element with its own below", async ({
		expect,
	}) => {
		expect.assertions(1);

		const cwd = fixture({
			"base.config.ts": 'export default { label: "base" };',
			"widget.config.luau": [
				"return {",
				'\t{ name = "one", extends = "./base.config.ts", label = function(below) return below .. "!" end },',
				'\t{ name = "two", label = function(below) return if below == nil then "none" else below end },',
				"}",
			].join("\n"),
		});

		const loaded = await loadConfigListAsync(source, { cwd, environment });

		expect(loaded!.map(({ config }) => config)).toStrictEqual([
			{ name: "one", label: "base!" },
			{ name: "two", label: "none" },
		]);
	});

	it("should refuse a function inside a list and name its key path", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.luau": 'return { roots = { "a", function() return "b" end } }',
		});

		await expect(loadConfigAsync(source, { cwd, environment })).rejects.toThrow(
			/widget\.config\.luau holds a function inside a list at roots\[2\]/u,
		);
	});

	it("should refuse a config that returns a function instead of a table", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.luau": "return function() return { threshold = 2 } end",
		});

		await expect(loadConfigAsync(source, { cwd, environment })).rejects.toThrow(
			/widget\.config\.luau returns a function\. Return a table, and put a function value at a key of it\./u,
		);
	});

	it("should name the file and key path of a Luau function that fails", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.luau":
				'return { options = { depth = function() error("no depth") end } }',
		});

		await expect(loadConfigAsync(source, { cwd, environment })).rejects.toThrow(
			/widget\.config\.luau failed in lute at options\.depth: .*no depth/u,
		);
	});
});

describe(loadConfigListAsync, () => {
	it("should load each element of an array export alone", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"base.config.ts": "export default { threshold: 5 };",
			"widget.config.ts":
				'export default [{ name: "one", extends: "./base.config.ts" }, { name: "two", label: "x" }];',
		});

		const loaded = await loadConfigListAsync(source, { cwd });

		expect(loaded!.map(({ config }) => config)).toStrictEqual([
			{ name: "one", threshold: 5 },
			{ name: "two", label: "x" },
		]);
	});

	it("should wrap a single export in a list", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({ "widget.config.json": '{ "label": "solo" }' });

		await expect(loadConfigListAsync(source, { cwd })).resolves.toMatchObject([
			{ config: { label: "solo" } },
		]);
	});

	it("should refuse elements without unique names", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"widget.config.ts": 'export default [{ name: "one" }, { name: "one" }];',
		});

		await expect(loadConfigListAsync(source, { cwd })).rejects.toThrow(/unique `name`/u);
	});

	it("should refuse an extends that names an array export", async ({ expect }) => {
		expect.assertions(1);

		const cwd = fixture({
			"list.config.ts": 'export default [{ name: "one" }];',
			"widget.config.ts": 'export default { extends: "./list.config.ts" };',
		});

		await expect(loadConfigListAsync(source, { cwd })).rejects.toThrow(
			/list\.config\.ts exports an array of configs, which extends cannot name/u,
		);
	});
});

describe(mergeLayers, () => {
	it("should let the last layer win and replace lists", ({ expect }) => {
		expect.assertions(1);

		expect(
			mergeLayers(
				{ options: { depth: 1, tags: ["a"] }, roots: ["x", "y"], threshold: 1 },
				{ options: { tags: ["b"] }, roots: ["z"], threshold: undefined },
			),
		).toStrictEqual({ options: { depth: 1, tags: ["b"] }, roots: ["z"], threshold: 1 });
	});
});
