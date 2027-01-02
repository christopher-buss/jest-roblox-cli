import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { describe, it, vi } from "vitest";

import { load, resolve } from "./luau-raw.mjs";

const requireFromTest = createRequire(import.meta.url);
const LUAU_FIXTURE_URL = pathToFileURL(
	requireFromTest.resolve("#test/fixtures/luau-raw/runner.luau"),
).href;

function mockNextResolve(url: string) {
	return vi.fn<Parameters<typeof resolve>[2]>().mockReturnValue({ url });
}

function mockNextLoad() {
	return vi
		.fn<Parameters<typeof load>[2]>()
		.mockReturnValue({ format: "module", source: "// original" });
}

describe("luau-raw", () => {
	describe(resolve, () => {
		it("should assign luau-raw format when resolved URL ends with .luau", ({ expect }) => {
			expect.assertions(1);

			const next = mockNextResolve("file:///project/src/runner.luau");
			const result = resolve("./runner.luau", {}, next);

			expect(result.format).toBe("luau-raw");
		});

		it("should assign luau-raw format when resolved URL ends with .lua", ({ expect }) => {
			expect.assertions(1);

			const next = mockNextResolve("file:///node_modules/@rbxts/react-globals/src/init.lua");
			const result = resolve("@rbxts/react-globals", {}, next);

			expect(result.format).toBe("luau-raw");
		});

		it("should claim the virtual asset module before node resolves it", ({ expect }) => {
			expect.assertions(2);

			const next = mockNextResolve("file:///unused");
			const result = resolve("virtual:istanbul-html-assets", {}, next);

			expect(result).toStrictEqual({
				format: "virtual",
				shortCircuit: true,
				url: "virtual:istanbul-html-assets",
			});
			expect(next).not.toHaveBeenCalled();
		});

		it("should claim the virtual plugin sources module before node resolves it", ({
			expect,
		}) => {
			expect.assertions(2);

			const next = mockNextResolve("file:///unused");
			const result = resolve("virtual:runner-plugin-sources", {}, next);

			expect(result.url).toBe("virtual:runner-plugin-sources");
			expect(next).not.toHaveBeenCalled();
		});

		it("should pass through non-lua resolved URLs unchanged", ({ expect }) => {
			expect.assertions(1);

			const next = mockNextResolve("file:///project/src/index.js");
			const result = resolve("./index.js", {}, next);

			expect(result.format).toBeUndefined();
		});
	});

	describe(load, () => {
		it("should export file content as string for .luau files", ({ expect }) => {
			expect.assertions(1);

			const result = load(LUAU_FIXTURE_URL, { format: "luau-raw" }, mockNextLoad());

			expect(result).toStrictEqual({
				format: "module",
				shortCircuit: true,
				source: "export default \"print('hello')\";",
			});
		});

		it("should export empty object for .lua files", ({ expect }) => {
			expect.assertions(1);

			const result = load(
				"file:///node_modules/@rbxts/react-globals/src/init.lua",
				{ format: "luau-raw" },
				mockNextLoad(),
			);

			expect(result).toStrictEqual({
				format: "module",
				shortCircuit: true,
				source: "export default {};",
			});
		});

		it("should build the virtual asset module", ({ expect }) => {
			expect.assertions(2);

			const { source, ...rest } = load(
				"virtual:istanbul-html-assets",
				{ format: "virtual" },
				mockNextLoad(),
			);

			expect(rest).toStrictEqual({ format: "module", shortCircuit: true });
			expect(source).toStartWith('export default {"html":[{"name":"base.css"');
		});

		it("should build the virtual plugin sources module", ({ expect }) => {
			expect.assertions(1);

			const result = load(
				"virtual:runner-plugin-sources",
				{ format: "virtual" },
				mockNextLoad(),
			);

			expect(result.source).toStartWith(
				'export default [{"path":"plugin/plugin.project.json"',
			);
		});

		it("should delegate to nextLoad for other formats", ({ expect }) => {
			expect.assertions(1);

			const next = mockNextLoad();
			const context = { format: "module" };
			load("file:///index.js", context, next);

			expect(next).toHaveBeenCalledExactlyOnceWith("file:///index.js", context);
		});
	});
});
