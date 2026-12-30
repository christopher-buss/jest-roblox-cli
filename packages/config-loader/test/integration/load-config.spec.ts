import { loadConfigAsync, loadConfigListAsync } from "@isentinel/config-loader";

import assert from "node:assert/strict";
import { describe, it } from "vitest";

import { memoryConfigRequest } from "#test/helpers/integration/config-request.ts";
import { source } from "#test/helpers/integration/widget.ts";

describe("load-config", () => {
	describe(loadConfigAsync, () => {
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

		it("should let a function value remove an item the files and base hold", async ({
			expect,
		}) => {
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
	});
});
