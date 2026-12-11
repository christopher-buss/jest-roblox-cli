import { loadConfigAsync, loadConfigListAsync, mergeLayers } from "@isentinel/config-loader";

import assert from "node:assert/strict";
import { describe, it } from "vitest";

import { memoryConfigRequest } from "#test/helpers/integration/config-request.ts";
import { source } from "#test/helpers/integration/widget.ts";

describe(loadConfigAsync, () => {
	it("should find nothing in a folder without a config file", async ({ expect }) => {
		expect.assertions(1);

		await expect(loadConfigAsync(source, memoryConfigRequest({}))).resolves.toBeUndefined();
	});

	it("should refuse a config file at the root and one in .config", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				".config/widget.ts": {},
				"widget.config.json": {},
			},
		});

		await expect(loadConfigAsync(source, request)).rejects.toThrow(
			/\.config.widget\.ts, widget\.config\.json/su,
		);
	});

	it("should load an explicit config file named without its extension", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: { "configs/custom.yaml": { threshold: 4 } },
		});

		await expect(
			loadConfigAsync(source, { configFile: "configs/custom", ...request }),
		).resolves.toMatchObject({ config: { threshold: 4 } });
	});

	it("should extend a folder's config file and a path without its extension", async ({
		expect,
	}) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"base/widget.config.toml": { label: "folder", threshold: 1 },
				"shared.json5": { roots: ["shared"] },
				"widget.config.ts": { extends: ["./base", "./shared"] },
			},
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { label: "folder", roots: ["shared"], threshold: 1 },
		});
	});

	it("should read a .luau config that holds only literals", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			files: {
				"widget.config.luau":
					'return { label = "luau", options = { depth = 2 }, roots = { "lib" } }',
			},
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { label: "luau", options: { depth: 2 }, roots: ["lib"] },
		});
	});

	it("should read an empty Luau table as a list only where the schema wants a list", async ({
		expect,
	}) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			files: {
				"widget.config.luau": "return { options = { tags = {} }, roots = {} }",
			},
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { options: { tags: [] }, roots: [] },
		});
	});

	it("should keep an empty Luau table as an object where the schema wants an object", async ({
		expect,
	}) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			files: { "widget.config.luau": "return { options = {} }" },
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { options: {} },
		});
	});

	it("should refuse two config files in one folder", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			files: { "widget.config.luau": "return {}" },
			scripts: {
				"widget.config.ts": {},
			},
		});

		await expect(loadConfigAsync(source, request)).rejects.toThrow(
			/widget\.config\.luau.*widget\.config\.ts/su,
		);
	});

	it("should load an explicit config file", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({ scripts: { "configs/custom.ts": { threshold: 9 } } });

		await expect(
			loadConfigAsync(source, { configFile: "configs/custom.ts", ...request }),
		).resolves.toMatchObject({ config: { threshold: 9 } });
	});

	it("should name an explicit config file that does not exist", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(source, {
				...memoryConfigRequest({}),
				configFile: "missing.config.ts",
			}),
		).rejects.toThrow(/Config file not found: .*missing\.config\.ts/u);
	});

	it("should merge an extends chain with the extending file last", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			files: {
				"base/root.config.luau":
					'return { label = "root", roots = { "a", "b" }, threshold = 1 }',
			},
			scripts: {
				"base/middle.config.json": { extends: "./root.config.luau", threshold: 2 },
				"widget.config.ts": { extends: "./base/middle.config.json", roots: ["c"] },
			},
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { label: "root", roots: ["c", "a", "b"], threshold: 2 },
		});
	});

	it("should let the first extends entry win over a later one", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"a.config.ts": { label: "a", threshold: 1 },
				"b.config.ts": { label: "b" },
				"widget.config.ts": { extends: ["./a.config.ts", "./b.config.ts"] },
			},
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { label: "a", threshold: 1 },
		});
	});

	it("should merge nested objects key by key", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"base.config.ts": { options: { depth: 1, tags: ["x"] } },
				"widget.config.ts": { extends: "./base.config.ts", options: { depth: 4 } },
			},
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { options: { depth: 4, tags: ["x"] } },
		});
	});

	it("should refuse an extends cycle", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"loop.config.ts": { extends: "./widget.config.ts" },
				"widget.config.ts": { extends: "./loop.config.ts" },
			},
		});

		await expect(loadConfigAsync(source, request)).rejects.toThrow(
			/Circular extends.*widget\.config\.ts -> .*loop\.config\.ts -> .*widget\.config\.ts/u,
		);
	});

	it("should name an extends target that does not exist", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"widget.config.ts": { extends: "./gone.config.ts" },
			},
		});

		await expect(loadConfigAsync(source, request)).rejects.toThrow(
			/Failed to resolve extends "\.\/gone\.config\.ts"/u,
		);
	});

	it("should hand a function value the layer below it", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			files: { "base.config.luau": 'return { roots = { "base" } }' },
			scripts: {
				"widget.config.ts": {
					extends: "./base.config.luau",
					roots: (below) => {
						assert(Array.isArray(below));
						return [...below, "mine"];
					},
				},
			},
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { roots: ["base", "mine"] },
		});
	});

	it("should let a function value remove an item the files and base hold", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"base.config.yaml": { roots: ["base", "drop"] },
				"widget.config.ts": {
					extends: "./base.config.yaml",
					roots: (below) => {
						assert(Array.isArray(below));
						return below.filter((root) => root !== "drop");
					},
				},
			},
		});

		await expect(
			loadConfigAsync(
				{ ...source, joinsBase: [["roots"]] },
				{ base: { roots: ["default", "drop"] }, ...request },
			),
		).resolves.toMatchObject({ config: { roots: ["base", "default"] } });
	});

	it("should hand a function value in the lowest file the request's base", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"widget.config.ts": {
					roots: (below) => {
						assert(Array.isArray(below));
						return [...below, "mine"];
					},
				},
			},
		});

		await expect(
			loadConfigAsync(source, { base: { roots: ["default"] }, ...request }),
		).resolves.toMatchObject({ config: { roots: ["default", "mine"] } });
	});

	it("should validate each file with the schema and name the file", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"base.config.json": { threshold: "high" },
				"widget.config.ts": { extends: "./base.config.json" },
			},
		});

		await expect(loadConfigAsync(source, request)).rejects.toThrow(
			/Invalid config in .*base\.config\.json: threshold must be a number/u,
		);
	});

	it("should refuse an array export unless the tool opts in", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: { "widget.config.ts": [{ label: "one" }] },
		});

		await expect(loadConfigAsync(source, request)).rejects.toThrow(
			/exports an array of configs/u,
		);
	});

	it("should run each prepare hook on a file's raw layer", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({ scripts: { "widget.config.ts": { legacy: true } } });

		await expect(
			loadConfigAsync(
				{
					...source,
					prepare: (layer) => {
						throw new Error(`refused ${Object.keys(layer).join(", ")}`);
					},
				},
				request,
			),
		).rejects.toThrow("refused legacy");
	});
});

describe(loadConfigListAsync, () => {
	it("should load each element of an array export alone", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"base.config.ts": { threshold: 5 },
				"widget.config.ts": [
					{ name: "one", extends: "./base.config.ts" },
					{ name: "two", label: "x" },
				],
			},
		});

		const loaded = await loadConfigListAsync(source, request);

		expect(loaded!.map(({ config }) => config)).toStrictEqual([
			{ name: "one", threshold: 5 },
			{ name: "two", label: "x" },
		]);
	});

	it("should wrap a single export in a list", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: { "widget.config.json": { label: "solo" } },
		});

		await expect(loadConfigListAsync(source, request)).resolves.toMatchObject([
			{ config: { label: "solo" } },
		]);
	});

	it("should refuse elements without unique names", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"widget.config.ts": [{ name: "one" }, { name: "one" }],
			},
		});

		await expect(loadConfigListAsync(source, request)).rejects.toThrow(/unique `name`/u);
	});

	it("should refuse an extends that names an array export", async ({ expect }) => {
		expect.assertions(1);

		const request = memoryConfigRequest({
			scripts: {
				"list.config.ts": [{ name: "one" }],
				"widget.config.ts": { extends: "./list.config.ts" },
			},
		});

		await expect(loadConfigListAsync(source, request)).rejects.toThrow(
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
