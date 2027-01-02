import { loadConfigAsync, loadConfigListAsync } from "@isentinel/config-loader";
import { createTemporaryDirectory } from "@isentinel/dev-vitest-utils/integration";

import path from "node:path";
import { describe, it } from "vitest";

import { source } from "#test/helpers/widget.ts";

function fixture(files: Record<string, string>): string {
	return createTemporaryDirectory("config-loader-lute-", files);
}

const LUTE_BINARY = "lute";

describe("lute", () => {
	describe(loadConfigAsync, () => {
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

		it("should report that the configured Lute binary was not found", async ({ expect }) => {
			expect.assertions(1);

			const cwd = fixture({
				"widget.config.luau": "local value = 1 + 1\nreturn { threshold = value }",
			});
			const missing = path.join(cwd, "no-lute");

			await expect(
				loadConfigAsync(source, { cwd, environment: { WIDGET_LUTE_PATH: missing } }),
			).rejects.toThrow(`"${missing}" was not found`);
		});
	});

	describe("luau function values", () => {
		const environment = { WIDGET_LUTE_PATH: LUTE_BINARY };

		it("should let a Luau function remove an item the files and base hold", async ({
			expect,
		}) => {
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
				"base.config.yaml":
					"projects: [{ name: keep, options: { depth: 1 } }, { name: drop }]",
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

		it("should refuse a config that returns a function instead of a table", async ({
			expect,
		}) => {
			expect.assertions(1);

			const cwd = fixture({
				"widget.config.luau": "return function() return { threshold = 2 } end",
			});

			await expect(loadConfigAsync(source, { cwd, environment })).rejects.toThrow(
				/widget\.config\.luau returns a function\. Return a table, and put a function value at a key of it\./u,
			);
		});

		it("should name the file and key path of a Luau function that fails", async ({
			expect,
		}) => {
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
});
