import { describe, it } from "vitest";

import { renderDefineConfigBlock, renderMoonwaveBlock, renderMoonwaveType } from "./moonwave.ts";

const DOCS = new Map([
	["Config", "The settings."],
	["Config.host", "The host\n\tmodules."],
	["Config.test", "Test settings."],
]);

const RECORD_TYPE = "{\n\t-- mirror-strip-next-line\n\thost: string?,\n\t[string]: never,\n}";

describe("moonwave", () => {
	describe(renderMoonwaveBlock, () => {
		it("should write the tags, then each paragraph on one line", ({ expect }) => {
			expect.assertions(1);

			expect(
				renderMoonwaveBlock(
					["@class ToolConfig"],
					"\n\n  The types\n  of a file.\n\n Each key.\n\n",
				),
			).toStrictEqual([
				"--[=[",
				"\t@class ToolConfig",
				"",
				"\tThe types of a file.",
				"",
				"\tEach key.",
				"]=]",
			]);
		});
	});

	describe(renderMoonwaveType, () => {
		it("should write a type with no fields as a type on one line", ({ expect }) => {
			expect.assertions(1);

			expect(
				renderMoonwaveType({
					name: "Target",
					comments: ["-- mirror-cut-next-line: x |"],
					describe: () => "A target.",
					fields: [],
					type: `string | ${RECORD_TYPE}`,
					within: "ToolConfig",
				}),
			).toStrictEqual([
				"--[=[",
				"\t-- mirror-cut-next-line: x |",
				"\t@type Target string | { host: string?, [string]: never }",
				"\t@within ToolConfig",
				"",
				"\tA target.",
				"]=]",
			]);
		});

		it("should write a record as an interface with a line for each field", ({ expect }) => {
			expect.assertions(1);

			expect(
				renderMoonwaveType({
					name: "Config",
					comments: [],
					describe: (path) => DOCS.get(path)!,
					fields: [
						{
							key: "host",
							comments: ["-- mirror-strip-next-line"],
							path: "Config.host",
							type: "string?",
						},
						{
							key: "test",
							comments: [],
							path: "Config.test",
							type: `${RECORD_TYPE}?`,
						},
					],
					type: "{}",
					within: "ToolConfig",
				}),
			).toStrictEqual([
				"--[=[",
				"\t@interface Config",
				"\t@within ToolConfig",
				"\t-- mirror-strip-next-line",
				"\t.host string? -- The host modules.",
				"\t.test { host: string?, [string]: never }? -- Test settings.",
				"",
				"\tThe settings.",
				"]=]",
			]);
		});
	});

	describe(renderDefineConfigBlock, () => {
		it("should document defineConfig taking one config or a list", ({ expect }) => {
			expect.assertions(2);

			const one = renderDefineConfigBlock({
				accepted: "Config",
				takesList: false,
				within: "ToolConfig",
			});
			const many = renderDefineConfigBlock({
				accepted: "Config | { Config }",
				takesList: true,
				within: "ToolConfig",
			});

			expect(one).toStrictEqual([
				"--[=[",
				"\t@function defineConfig",
				"\t@within ToolConfig",
				"\t@param config Config -- A config.",
				"\t@return Config -- The same value, unchanged.",
				"",
				"\tTypes a config file's settings and returns them unchanged.",
				"]=]",
			]);
			expect(many).toContain(
				"\t@param config Config | { Config } -- A config, or a list of configs.",
			);
		});
	});
});
