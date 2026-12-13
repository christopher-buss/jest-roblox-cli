import { type } from "arktype";
import { describe, it } from "vitest";

import { renderLuauConfigTypes } from "./luau-module.ts";

const OPTIONS = {
	docClass: { name: "ToolConfig", description: "The types of a tool config file." },
	docs: { get: (path: string) => `About ${path}.` },
	generator: "scripts/write.ts",
};

function configTypeOf(source: string): string {
	const start = source.indexOf("export type Config = ");
	return source.slice(start, source.indexOf("\n}\n", start) + 2);
}

describe(renderLuauConfigTypes, () => {
	it("should write the module header, Config and a pass-through defineConfig", ({ expect }) => {
		expect.assertions(1);

		const schema = type({ "+": "reject", "root?": "string" });

		expect(renderLuauConfigTypes(schema, OPTIONS)).toBe(
			[
				"--!strict",
				"-- Generated from the config schema by scripts/write.ts. Do not edit.",
				"--[=[",
				"\t@class ToolConfig",
				"",
				"\tThe types of a tool config file.",
				"]=]",
				"",
				"--[=[",
				"\t@interface Config",
				"\t@within ToolConfig",
				"\t.extends (string | { string })? -- About Config.extends.",
				"\t.root string? -- About Config.root.",
				"",
				"\tAbout Config.",
				"]=]",
				"export type Config = {",
				"\textends: (string | { string })?,",
				"\troot: string?,",
				"\t[string]: never,",
				"}",
				"",
				"--[=[",
				"\t@function defineConfig",
				"\t@within ToolConfig",
				"\t@param config Config -- A config.",
				"\t@return Config -- The same value, unchanged.",
				"",
				"\tTypes a config file's settings and returns them unchanged.",
				"]=]",
				"local function defineConfig(config: Config): Config",
				"\treturn config",
				"end",
				"",
				"return {",
				"\tdefineConfig = defineConfig,",
				"}",
				"",
			].join("\n"),
		);
	});

	it("should write each value shape a Luau config can hold", ({ expect }) => {
		expect.assertions(1);

		const schema = type({
			"backend": "'lute' | 'ocale'",
			"count?": "number.integer > 0",
			"define?": { "[string]": "string" },
			"flag?": "boolean",
			"gameOutput?": "string | true",
			"name?": "string > 0",
			"options?": { "+": "reject", "depth?": "number" },
			"pair?": ["'agent'", "object"],
			"roots?": "string[]",
		});

		expect(configTypeOf(renderLuauConfigTypes(schema, OPTIONS))).toBe(
			[
				"export type Config = {",
				'\tbackend: "lute" | "ocale",',
				"\tcount: number?,",
				"\tdefine: {",
				"\t\t[string]: string,",
				"\t}?,",
				"\textends: (string | { string })?,",
				"\tflag: boolean?,",
				"\tgameOutput: (string | true)?,",
				"\tname: string?,",
				"\toptions: {",
				"\t\tdepth: number?,",
				"\t\t[string]: never,",
				"\t}?,",
				'\tpair: ({ "agent" | { [string]: unknown } } | ((below: { "agent" | { [string]: unknown } }) -> { "agent" | { [string]: unknown } }))?,',
				"\troots: ({ string } | ((below: { string }) -> { string }))?,",
				"\t[string]: unknown,",
				"}",
			].join("\n"),
		);
	});

	it("should let a list key at any depth take a function of the list below it", ({ expect }) => {
		expect.assertions(1);

		const schema = type({
			"+": "reject",
			"ignore": "string[]",
			"test?": { "+": "reject", "regex?": "string[] | string", "roots?": "string[]" },
		});

		expect(configTypeOf(renderLuauConfigTypes(schema, OPTIONS))).toBe(
			[
				"export type Config = {",
				"\textends: (string | { string })?,",
				"\tignore: { string } | ((below: { string }) -> { string }),",
				"\ttest: {",
				"\t\tregex: (string | { string })?,",
				"\t\troots: ({ string } | ((below: { string }) -> { string }))?,",
				"\t\t[string]: never,",
				"\t}?,",
				"\t[string]: never,",
				"}",
			].join("\n"),
		);
	});

	it("should leave out a value a Luau config cannot hold", ({ expect }) => {
		expect.assertions(1);

		const schema = type({
			"+": "reject",
			"hook?": "Function",
			"rules?": type({ name: "string", apply: "Function" }).or("'inline'").array(),
		});

		expect(configTypeOf(renderLuauConfigTypes(schema, OPTIONS))).toBe(
			[
				"export type Config = {",
				"\textends: (string | { string })?,",
				'\trules: ({ "inline" } | ((below: { "inline" }) -> { "inline" }))?,',
				"\t[string]: never,",
				"}",
			].join("\n"),
		);
	});

	it("should merge the lists of a union into one list, which Luau can check a literal against", ({
		expect,
	}) => {
		expect.assertions(1);

		const schema = type({
			"+": "reject",
			"formatters?": type(["'agent'", { "max?": "number" }])
				.or(["'json'", { "+": "reject" }])
				.or("'default'")
				.array(),
		});

		expect(renderLuauConfigTypes(schema, OPTIONS)).toContain(
			[
				'\tformatters: ({ { "agent" | {',
				"\t\tmax: number?,",
				"\t\t[string]: unknown,",
				'\t} | "json" | {',
				"\t\t[string]: never,",
				'\t} } | "default" } | ((below: { { "agent" | {',
			].join("\n"),
		);
	});

	it("should leave undefined out and keep a string literal that names a keyword", ({
		expect,
	}) => {
		expect.assertions(1);

		const schema = type({
			"+": "reject",
			"keyword": "'undefined'",
			"outputPath?": "string | undefined",
		});

		expect(renderLuauConfigTypes(schema, OPTIONS)).toContain(
			'\tkeyword: "undefined",\n\toutputPath: string?,',
		);
	});

	it("should write a piped value as the value it takes, and leave out null", ({ expect }) => {
		expect.assertions(1);

		const schema = type({
			"+": "reject",
			"empty?": "null",
			"five?": "5",
			"hookList?": "Function[]",
			"hookOrName?": "Function[] | string",
			"hooks?": { "[string]": "Function" },
			"size?": type("string").pipe((text) => text.length),
			"trimmed?": type("string").pipe((text) => text.trim(), type("number")),
		});

		expect(configTypeOf(renderLuauConfigTypes(schema, OPTIONS))).toBe(
			[
				"export type Config = {",
				"\textends: (string | { string })?,",
				"\tfive: number?,",
				"\thookOrName: string?,",
				"\thooks: {",
				"\t\t[string]: never,",
				"\t}?,",
				"\tsize: string?,",
				"\ttrimmed: string?,",
				"\t[string]: never,",
				"}",
			].join("\n"),
		);
	});

	it("should merge true and false into boolean, and keep false beside another type", ({
		expect,
	}) => {
		expect.assertions(1);

		const schema = type({
			"+": "reject",
			"flag?": "true | false",
			"output?": "string | false",
		});

		expect(configTypeOf(renderLuauConfigTypes(schema, OPTIONS))).toBe(
			[
				"export type Config = {",
				"\textends: (string | { string })?,",
				"\tflag: boolean?,",
				"\toutput: (string | false)?,",
				"\t[string]: never,",
				"}",
			].join("\n"),
		);
	});

	it("should bracket an optional union that follows a table", ({ expect }) => {
		expect.assertions(1);

		const options = type({ "+": "reject", "inner?": "string | true" });
		const schema = type({ "+": "reject", "options?": options.or("boolean") });

		expect(configTypeOf(renderLuauConfigTypes(schema, OPTIONS))).toBe(
			[
				"export type Config = {",
				"\textends: (string | { string })?,",
				"\toptions: ({",
				"\t\tinner: (string | true)?,",
				"\t\t[string]: never,",
				"\t} | boolean)?,",
				"\t[string]: never,",
				"}",
			].join("\n"),
		);
	});

	it("should close a table whose key type a Luau config cannot hold", ({ expect }) => {
		expect.assertions(1);

		const schema = type({ "+": "reject", "byTag?": { "[symbol]": "string" } });

		expect(configTypeOf(renderLuauConfigTypes(schema, OPTIONS))).toBe(
			[
				"export type Config = {",
				"\tbyTag: {",
				"\t\t[string]: never,",
				"\t}?,",
				"\textends: (string | { string })?,",
				"\t[string]: never,",
				"}",
			].join("\n"),
		);
	});

	it("should keep the schema's own extends", ({ expect }) => {
		expect.assertions(1);

		const schema = type({ "+": "reject", "extends?": "string", "root?": "string" });

		expect(configTypeOf(renderLuauConfigTypes(schema, OPTIONS))).toBe(
			[
				"export type Config = {",
				"\textends: string?,",
				"\troot: string?,",
				"\t[string]: never,",
				"}",
			].join("\n"),
		);
	});

	it("should quote a key that is not a Luau name", ({ expect }) => {
		expect.assertions(1);

		const schema = type({ "+": "reject", "end?": "string", "with-dash?": "string" });

		expect(renderLuauConfigTypes(schema, OPTIONS)).toContain(
			'\t["end"]: string?,\n\textends: (string | { string })?,\n\t["with-dash"]: string?,',
		);
	});

	it("should refer to a named type wherever the schema holds it", ({ expect }) => {
		expect.assertions(1);

		const backend = type("'lute' | 'ocale'");
		const project = type({ "+": "reject", backend });
		const schema = type({ "+": "reject", "backend?": backend, "projects?": project.array() });

		expect(
			renderLuauConfigTypes(schema, {
				...OPTIONS,
				types: [
					["Backend", backend],
					["Project", project],
				],
			}),
		).toContain(
			[
				"]=]",
				'export type Backend = "lute" | "ocale"',
				"",
				"--[=[",
				"\t@interface Project",
				"\t@within ToolConfig",
				"\t.backend Backend -- About Project.backend.",
				"",
				"\tAbout Project.",
				"]=]",
				"export type Project = {",
				"\tbackend: Backend,",
				"\t[string]: never,",
				"}",
				"",
				"--[=[",
				"\t@interface Config",
				"\t@within ToolConfig",
				"\t.backend Backend? -- About Config.backend.",
				"\t.extends (string | { string })? -- About Config.extends.",
				"\t.projects ({ Project } | ((below: { Project }) -> { Project }))? -- About Config.projects.",
				"",
				"\tAbout Config.",
				"]=]",
				"export type Config = {",
				"\tbackend: Backend?,",
				"\textends: (string | { string })?,",
				"\tprojects: ({ Project } | ((below: { Project }) -> { Project }))?,",
				"\t[string]: never,",
				"}",
			].join("\n"),
		);
	});

	it("should document a type that is not a record with its type on one line", ({ expect }) => {
		expect.assertions(1);

		const target = type({ "+": "reject", "name?": "string" }).or("string");

		expect(
			renderLuauConfigTypes(type({ "+": "reject" }), {
				...OPTIONS,
				types: [["Target", target]],
			}),
		).toContain(
			[
				"--[=[",
				"\t@type Target string | { name: string?, [string]: never }",
				"\t@within ToolConfig",
				"",
				"\tAbout Target.",
				"]=]",
				"export type Target = string | {",
			].join("\n"),
		);
	});

	it("should write a comment above the line it names and above its doc line", ({ expect }) => {
		expect.assertions(1);

		const backend = type("'lute' | 'ocale'");
		const schema = type({
			"+": "reject",
			"host?": "string",
			"test?": { "+": "reject", "root?": "string" },
		});

		expect(
			renderLuauConfigTypes(schema, {
				comments: new Map([
					["Backend", ['mirror-cut-next-line: "lute" |']],
					["Config.host", ["mirror-strip-next-line"]],
					["Config.test.root", ["mirror-strip-next-line"]],
				]),
				...OPTIONS,
				types: [["Backend", backend]],
			}),
		).toContain(
			[
				"--[=[",
				'\t-- mirror-cut-next-line: "lute" |',
				'\t@type Backend "lute" | "ocale"',
				"\t@within ToolConfig",
				"",
				"\tAbout Backend.",
				"]=]",
				'-- mirror-cut-next-line: "lute" |',
				'export type Backend = "lute" | "ocale"',
				"",
				"--[=[",
				"\t@interface Config",
				"\t@within ToolConfig",
				"\t.extends (string | { string })? -- About Config.extends.",
				"\t-- mirror-strip-next-line",
				"\t.host string? -- About Config.host.",
				"\t.test { root: string?, [string]: never }? -- About Config.test.",
				"",
				"\tAbout Config.",
				"]=]",
				"export type Config = {",
				"\textends: (string | { string })?,",
				"\t-- mirror-strip-next-line",
				"\thost: string?,",
				"\ttest: {",
				"\t\t-- mirror-strip-next-line",
				"\t\troot: string?,",
			].join("\n"),
		);
	});

	it("should write each comment line of a list above its line", ({ expect }) => {
		expect.assertions(1);

		const backend = type("'lute' | 'ocale' | 'rex'");

		expect(
			renderLuauConfigTypes(type({ "+": "reject" }), {
				comments: new Map([["Backend", ['mirror-cut-next-line: "lute" |', "second line"]]]),
				...OPTIONS,
				types: [["Backend", backend]],
			}),
		).toContain(
			[
				'-- mirror-cut-next-line: "lute" |',
				"-- second line",
				'export type Backend = "lute" | "ocale" | "rex"',
			].join("\n"),
		);
	});

	it("should write a description's paragraphs as lines and a field's doc on one line", ({
		expect,
	}) => {
		expect.assertions(1);

		const schema = type({ "+": "reject", "extends?": "string", "ignore?": "string[]" });
		const documentation = new Map([
			["Config", "  The settings\n  of a file.\n\n  Each key is optional.  "],
			["Config.extends", "A base config."],
			["Config.ignore", "Globs to skip.\n\nJoins the default list."],
		]);

		expect(renderLuauConfigTypes(schema, { ...OPTIONS, docs: documentation })).toContain(
			[
				"\t.extends string? -- A base config.",
				"\t.ignore ({ string } | ((below: { string }) -> { string }))? -- Globs to skip. Joins the default list.",
				"",
				"\tThe settings of a file.",
				"",
				"\tEach key is optional.",
				"]=]",
			].join("\n"),
		);
	});

	it("should refuse a member with no doc text, naming it", ({ expect }) => {
		expect.assertions(2);

		const schema = type({ "+": "reject", "extends?": "string", "root?": "string" });

		expect(() => {
			renderLuauConfigTypes(schema, { ...OPTIONS, docs: new Map() });
		}).toThrow("The Luau config member Config.extends has no doc text");
		expect(() => {
			renderLuauConfigTypes(schema, {
				...OPTIONS,
				docs: new Map([
					["Config", "The settings."],
					["Config.extends", "A base config."],
				]),
			});
		}).toThrow("The Luau config member Config.root has no doc text");
	});

	it("should refuse a type with no doc text, naming it", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			renderLuauConfigTypes(type({ "+": "reject", "extends?": "string" }), {
				...OPTIONS,
				docs: new Map([["Config.extends", "A base config."]]),
			});
		}).toThrow("The Luau config member Config has no doc text");
	});

	it("should refuse a comment that names no line", ({ expect }) => {
		expect.assertions(1);

		const schema = type({ "+": "reject", "root?": "string" });

		expect(() => {
			renderLuauConfigTypes(schema, {
				comments: new Map([
					["Config.gone", ["note"]],
					["Config.lost", ["note"]],
				]),
				...OPTIONS,
			});
		}).toThrow(
			"No line of the Luau config types matches the comment at Config.gone, Config.lost",
		);
	});

	it("should refuse a named type that a Luau config cannot hold", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			renderLuauConfigTypes(type({ "+": "reject" }), {
				...OPTIONS,
				types: [["Hook", type("Function")]],
			});
		}).toThrow("The config type Hook holds no value a Luau config can hold");
	});

	it("should let defineConfig take a list of configs when the tool reads one", ({ expect }) => {
		expect.assertions(1);

		const schema = type({ "+": "reject", "name?": "string" });

		expect(renderLuauConfigTypes(schema, { ...OPTIONS, list: true })).toContain(
			"local function defineConfig(config: Config | { Config }): Config | { Config }",
		);
	});
});
