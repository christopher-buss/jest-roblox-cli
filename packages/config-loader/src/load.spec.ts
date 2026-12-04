import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { type } from "arktype";
import * as path from "node:path";
import { describe, it } from "vitest";

import type { ConfigValue } from "./config-value.ts";
import {
	type ConfigSource,
	loadConfigAsync,
	loadConfigListAsync,
	type LoadRequest,
} from "./load.ts";
import type { ChildProcessRunner } from "./ports.ts";

const ROOT = path.resolve("/project");

const schema = type({
	"label?": "string",
	"name?": "string",
	"roots?": "string[]",
	"threshold?": "number",
}).onUndeclaredKey("reject");

const source = {
	name: "widget",
	luteVariable: "WIDGET_LUTE_PATH",
	schema,
} satisfies ConfigSource<typeof schema.infer>;

interface Fixture {
	readonly files?: Record<string, string>;
	readonly packages?: Record<string, string>;
	readonly scripts?: Record<string, ConfigValue>;
}

type Callback = (error: Error | null, stdout: string, stderr: string) => void;

interface LuteReplies {
	readonly call?: string;
	readonly evaluate: string;
}

function requestFor(
	{ files = {}, packages = {}, scripts = {} }: Fixture,
	extra: Partial<LoadRequest> = {},
): LoadRequest {
	const seeded: Record<string, string> = {};
	for (const [file, contents] of Object.entries(files)) {
		seeded[path.join(ROOT, file)] = contents;
	}

	for (const file of Object.keys(scripts)) {
		seeded[path.join(ROOT, file)] = "";
	}

	const { fileSystem } = createMemoryFileSystem({ ...seeded, [path.join(ROOT, ".keep")]: "" });
	return {
		cwd: ROOT,
		environment: {},
		ports: {
			childProcess: fromAny({
				execFile: () => {
					throw new Error("lute should not run");
				},
			}),
			fileSystem,
			importScript: async (file) => scripts[path.relative(ROOT, file).replaceAll("\\", "/")],
			resolvePackage: (entry) => packages[entry],
		},
		...extra,
	};
}

function replyFor(args: Array<string>, replies: LuteReplies): string {
	if (args[0] === "--version") {
		return "1.0.1";
	}

	return (args[3] === undefined ? replies.evaluate : replies.call) ?? "";
}

function luteReplying(request: LoadRequest, replies: LuteReplies) {
	const runs: Array<Array<string>> = [];
	const calls: Array<string> = [];
	const fileSystem = request.ports!.fileSystem!;
	const childProcess: ChildProcessRunner = fromAny({
		// eslint-disable-next-line better-max-params/better-max-params -- fakes the Node execFile signature.
		execFile: (_binary: string, args: Array<string>, _options: unknown, callback: Callback) => {
			runs.push(args);
			if (args[3] !== undefined) {
				calls.push(fileSystem.readFileSync(args[3], "utf-8"));
			}

			callback(null, replyFor(args, replies), "");
			return {};
		},
	});

	return {
		calls,
		request: {
			...request,
			ports: { ...request.ports, childProcess, temporaryDirectory: ROOT },
		},
		runs,
	};
}

describe(loadConfigAsync, () => {
	it("should call a Luau function value with the value below it in one more lute run", async ({
		expect,
	}) => {
		expect.assertions(3);

		const { calls, request, runs } = luteReplying(
			requestFor(
				{
					files: {
						"base.luau": 'return { roots = { "base", "drop" } }',
						"widget.config.luau":
							'return { extends = "./base.luau", roots = function(below) return below end }',
					},
				},
				{ base: { roots: ["default"] } },
			),
			{
				call: '<<config-loader:luau-config-value>>[{"value":["base"]}]\n',
				evaluate:
					'<<config-loader:luau-config-functions>>[["roots"]]\n<<config-loader:luau-config-value>>{"extends":"./base.luau"}\n',
			},
		);

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { roots: ["base"] },
		});
		expect(runs.map((args) => args.length)).toStrictEqual([1, 3, 4]);
		expect(JSON.parse(calls[0]!)).toStrictEqual([{ below: ["base", "drop"], path: ["roots"] }]);
	});

	it("should run a Luau config without function values in lute once", async ({ expect }) => {
		expect.assertions(2);

		const { request, runs } = luteReplying(
			requestFor({ files: { "widget.config.luau": "return { threshold = 1 + 1 }" } }),
			{ evaluate: '<<config-loader:luau-config-value>>{"threshold":2}\n' },
		);

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { threshold: 2 },
		});
		expect(runs.map(([first]) => first)).toStrictEqual(["--version", "run"]);
	});

	it("should call the Luau function values of each array element apart", async ({ expect }) => {
		expect.assertions(2);

		const { calls, request } = luteReplying(
			requestFor({
				files: {
					"widget.config.luau":
						'return { { name = "a" }, { name = "b", roots = function(below) return below end } }',
				},
			}),
			{
				call: '<<config-loader:luau-config-value>>[{"value":["b"]}]\n',
				evaluate:
					'<<config-loader:luau-config-functions>>[[2,"roots"]]\n<<config-loader:luau-config-value>>[{"name":"a"},{"name":"b"}]\n',
			},
		);

		await expect(loadConfigListAsync(source, request)).resolves.toMatchObject([
			{ config: { name: "a" } },
			{ config: { name: "b", roots: ["b"] } },
		]);
		expect(calls.map((json) => JSON.parse(json))).toStrictEqual([[{ path: [2, "roots"] }]]);
	});

	it("should call the Luau function values of a single config in a config list", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { request } = luteReplying(
			requestFor({
				files: {
					"widget.config.luau": 'return { roots = function(below) return { "own" } end }',
				},
			}),
			{
				call: '<<config-loader:luau-config-value>>[{"value":["own"]}]\n',
				evaluate:
					'<<config-loader:luau-config-functions>>[["roots"]]\n<<config-loader:luau-config-value>>{}\n',
			},
		);

		await expect(loadConfigListAsync(source, request)).resolves.toMatchObject([
			{ config: { roots: ["own"] } },
		]);
	});

	it("should find nothing when the folder holds no config file", async ({ expect }) => {
		expect.assertions(1);

		await expect(loadConfigAsync(source, requestFor({}))).resolves.toBeUndefined();
	});

	it("should name each config file when a folder holds two", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					files: { "widget.config.json": "{}", "widget.config.luau": "return {}" },
				}),
			),
		).rejects.toThrow(
			`Found widget.config.json, widget.config.luau in ${ROOT}. Keep one widget config file.`,
		);
	});

	it("should discover the config file when the request names none", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({ scripts: { "widget.config.json": {} } }, { configFile: undefined }),
			),
		).resolves.toMatchObject({ file: path.join(ROOT, "widget.config.json") });
	});

	it("should name a config file the request names that does not exist", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(source, requestFor({}, { configFile: "other.luau" })),
		).rejects.toThrow(`Config file not found: ${path.join(ROOT, "other.luau")}`);
	});

	it("should let the first extends entry win and the extending file win over both", async ({
		expect,
	}) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					files: {
						"a.luau": 'return { label = "a", threshold = 1 }',
						"b.luau": 'return { label = "b", name = "b", threshold = 2 }',
						"widget.config.luau":
							'return { extends = { "./a.luau", "./b.luau" }, threshold = 3 }',
					},
				}),
			),
		).resolves.toStrictEqual({
			config: { name: "b", label: "a", threshold: 3 },
			file: path.join(ROOT, "widget.config.luau"),
		});
	});

	it("should join lists in file order: the extending file, then each extends entry's chain", async ({
		expect,
	}) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					files: {
						"a-base.luau": 'return { roots = { "a-base" } }',
						"a.luau": 'return { extends = "./a-base.luau", roots = { "a" } }',
						"b.luau": 'return { roots = { "b" } }',
						"widget.config.luau":
							'return { extends = { "./a.luau", "./b.luau" }, roots = { "top" } }',
					},
				}),
			),
		).resolves.toMatchObject({ config: { roots: ["top", "a", "a-base", "b"] } });
	});

	it("should replace the base's list unless the tool marks it to join", async ({ expect }) => {
		expect.assertions(2);

		const request = requestFor(
			{ files: { "widget.config.luau": 'return { label = "x", roots = { "mine" } }' } },
			{ base: { label: "default", roots: ["default"] } },
		);

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { label: "x", roots: ["mine"] },
		});
		await expect(
			loadConfigAsync({ ...source, joinsBase: [["roots"]] }, request),
		).resolves.toMatchObject({ config: { roots: ["mine", "default"] } });
	});

	it("should accept an empty Luau extends table", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					files: { "widget.config.luau": "return { extends = {}, threshold = 1 }" },
				}),
			),
		).resolves.toMatchObject({ config: { threshold: 1 } });
	});

	it("should refuse an extends that is not a path or a list of paths", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({ files: { "widget.config.luau": "return { extends = 1 }" } }),
			),
		).rejects.toThrow("sets extends to something that is not a path or a list of paths");
	});

	it("should refuse an extends table with keys", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					files: { "widget.config.luau": 'return { extends = { base = "./a.luau" } }' },
				}),
			),
		).rejects.toThrow("sets extends to something that is not a path or a list of paths");
	});

	it("should name the whole cycle when two files extend each other", async ({ expect }) => {
		expect.assertions(1);

		const entry = path.join(ROOT, "widget.config.luau");
		const other = path.join(ROOT, "a.luau");

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					files: {
						"a.luau": 'return { extends = "./widget.config.luau" }',
						"widget.config.luau": 'return { extends = "./a.luau" }',
					},
				}),
			),
		).rejects.toThrow(`Circular extends detected: ${entry} -> ${other} -> ${entry}.`);
	});

	it("should refuse a file that extends itself", async ({ expect }) => {
		expect.assertions(1);

		const file = path.join(ROOT, "widget.config.luau");

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					files: { "widget.config.luau": 'return { extends = "./widget.config.luau" }' },
				}),
			),
		).rejects.toThrow(`Circular extends detected: ${file} -> ${file}.`);
	});

	it("should refuse a Luau config that does not return a table", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(source, requestFor({ files: { "widget.config.luau": "return 1" } })),
		).rejects.toThrow("must return a table");
	});

	it("should refuse a list element that is not a config", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigListAsync(
				source,
				requestFor({ files: { "widget.config.luau": "return { 1 }" } }),
			),
		).rejects.toThrow("must export a config object");
	});

	it("should read the lute variables from the process when the request has none", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { environment: _environment, ...request } = requestFor({
			files: { "widget.config.luau": "return { threshold = 1 }" },
		});

		await expect(loadConfigAsync(source, request)).resolves.toMatchObject({
			config: { threshold: 1 },
		});
	});

	it("should leave the base out of the result", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor(
					{ files: { "widget.config.luau": "return { threshold = 1 }" } },
					{ base: { label: "default" } },
				),
			),
		).resolves.toStrictEqual({
			config: { threshold: 1 },
			file: path.join(ROOT, "widget.config.luau"),
		});
	});

	it("should leave the base out of a record the file sets", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				{
					...source,
					schema: type({ "options?": { "depth?": "number", "keep?": "string" } }),
				},
				requestFor(
					{ files: { "widget.config.luau": "return { options = { depth = 2 } }" } },
					{ base: { options: { depth: 1, keep: "default" } } },
				),
			),
		).resolves.toStrictEqual({
			config: { options: { depth: 2 } },
			file: path.join(ROOT, "widget.config.luau"),
		});
	});

	it("should run the prepare hook on each file without its extends", async ({ expect }) => {
		expect.assertions(1);

		const seen: Array<string> = [];

		await loadConfigAsync(
			{
				...source,
				prepare: (layer, file) => {
					seen.push(`${path.basename(file)}:${Object.keys(layer).join(",")}`);
					return layer;
				},
			},
			requestFor({
				files: {
					"base.luau": "return { threshold = 1 }",
					"widget.config.luau": 'return { extends = "./base.luau", label = "x" }',
				},
			}),
		);

		expect(seen).toStrictEqual(["widget.config.luau:label", "base.luau:threshold"]);
	});
});

describe("script configs", () => {
	it("should load an explicit script config", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor(
					{ scripts: { "custom.ts": { threshold: 2 } } },
					{ configFile: "custom.ts" },
				),
			),
		).resolves.toMatchObject({ config: { threshold: 2 } });
	});

	it("should refuse an array export", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(source, requestFor({ scripts: { "widget.config.ts": [{}] } })),
		).rejects.toThrow(
			`${path.join(ROOT, "widget.config.ts")} exports an array of configs, but widget reads one config.`,
		);
	});

	it("should name the file whose settings the schema refuses", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({ scripts: { "widget.config.ts": { threshold: "x" } } }),
			),
		).rejects.toThrow(
			`Invalid config in ${path.join(ROOT, "widget.config.ts")}: threshold must be a number`,
		);
	});

	it("should refuse a base that holds a value a config cannot hold", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor(
					{ scripts: { "widget.config.ts": {} } },
					{ base: { label: Symbol("label") } },
				),
			),
		).rejects.toThrow("The base layer holds a value a config cannot hold");
	});

	it("should extend a file a package names", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					packages: { "widget-preset": path.join(ROOT, "preset.ts") },
					scripts: {
						"preset.ts": { label: "preset" },
						"widget.config.ts": { extends: "widget-preset" },
					},
				}),
			),
		).resolves.toMatchObject({ config: { label: "preset" } });
	});

	it.for([".config/widget.ts", ".config/widget.config.ts"])(
		"should discover %s",
		async (file, { expect }) => {
			expect.assertions(1);

			await expect(
				loadConfigAsync(source, requestFor({ scripts: { [file]: { label: "found" } } })),
			).resolves.toStrictEqual({
				config: { label: "found" },
				file: path.join(ROOT, file),
			});
		},
	);

	it("should resolve a config file named without its extension", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({ scripts: { "a.yaml": { label: "a" } } }, { configFile: "a" }),
			),
		).resolves.toMatchObject({ file: path.join(ROOT, "a.yaml") });
	});

	it("should extend the config file a folder holds", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					scripts: {
						"base/.config/widget.toml": { label: "base", threshold: 1 },
						"widget.config.ts": { extends: "./base", label: "top" },
					},
				}),
			),
		).resolves.toMatchObject({ config: { label: "top", threshold: 1 } });
	});

	it("should name an extends that does not resolve", async ({ expect }) => {
		expect.assertions(2);

		await expect(
			loadConfigAsync(
				source,
				requestFor({ scripts: { "widget.config.ts": { extends: "missing-preset" } } }),
			),
		).rejects.toThrow(
			`Failed to resolve extends "missing-preset" from ${path.join(ROOT, "widget.config.ts")}.`,
		);
		await expect(
			loadConfigAsync(
				source,
				requestFor({ scripts: { "widget.config.ts": { extends: "./gone.ts" } } }),
			),
		).rejects.toThrow('Failed to resolve extends "./gone.ts"');
	});

	it("should refuse an extends that names an array export", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigAsync(
				source,
				requestFor({
					scripts: { "list.ts": [{}], "widget.config.ts": { extends: "./list.ts" } },
				}),
			),
		).rejects.toThrow(
			`${path.join(ROOT, "list.ts")} exports an array of configs, which extends cannot name.`,
		);
	});
});

describe(loadConfigListAsync, () => {
	it("should find nothing when the folder holds no config file", async ({ expect }) => {
		expect.assertions(1);

		await expect(loadConfigListAsync(source, requestFor({}))).resolves.toBeUndefined();
	});

	it("should take one unnamed element", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigListAsync(
				source,
				requestFor({ files: { "widget.config.luau": "return { { threshold = 1 } }" } }),
			),
		).resolves.toMatchObject([{ config: { threshold: 1 } }]);
	});

	it("should load a single export as a list of one", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigListAsync(
				source,
				requestFor({ files: { "widget.config.luau": "return { threshold = 1 }" } }),
			),
		).resolves.toMatchObject([{ config: { threshold: 1 } }]);
	});

	it("should load uniquely named elements in export order", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigListAsync(
				source,
				requestFor({
					files: { "widget.config.luau": 'return { { name = "a" }, { name = "b" } }' },
				}),
			),
		).resolves.toMatchObject([{ config: { name: "a" } }, { config: { name: "b" } }]);
	});

	it("should refuse two elements when one has no name", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigListAsync(
				source,
				requestFor({
					files: {
						"widget.config.luau": 'return { { name = "a" }, { threshold = 1 } }',
					},
				}),
			),
		).rejects.toThrow(
			`Config at index 1 of ${path.join(ROOT, "widget.config.luau")} has no \`name\`. A file that exports 2 configs needs a unique \`name\` on each.`,
		);
	});

	it("should name the index of a repeated name", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigListAsync(
				source,
				requestFor({
					files: {
						"widget.config.luau":
							'return { { name = "a" }, { name = "b" }, { name = "a" } }',
					},
				}),
			),
		).rejects.toThrow(
			`Config at index 2 of ${path.join(ROOT, "widget.config.luau")} repeats the name "a".`,
		);
	});

	it("should name the index of an element that fails validation", async ({ expect }) => {
		expect.assertions(1);

		const file = path.join(ROOT, "widget.config.luau");

		await expect(
			loadConfigListAsync(
				source,
				requestFor({
					files: {
						"widget.config.luau":
							'return { { name = "a" }, { name = "b", threshold = "high" } }',
					},
				}),
			),
		).rejects.toThrow(
			`Config at index 1 of ${file}: Invalid config in ${file}: threshold must be a number`,
		);
	});

	it("should keep an element's failure as the cause of its indexed error", async ({ expect }) => {
		expect.assertions(1);

		const file = path.join(ROOT, "widget.config.luau");

		await expect(
			loadConfigListAsync(
				source,
				requestFor({
					files: {
						"widget.config.luau":
							'return { { name = "a" }, { name = "b", threshold = "high" } }',
					},
				}),
			),
		).rejects.toHaveProperty(
			"cause.message",
			`Invalid config in ${file}: threshold must be a number`,
		);
	});

	it("should name no index when the file exports one config", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigListAsync(
				source,
				requestFor({ files: { "widget.config.luau": 'return { threshold = "high" }' } }),
			),
		).rejects.toThrow(/^Invalid config in /u);
	});

	it("should name the index of an element that is not a record", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadConfigListAsync(
				source,
				requestFor({ files: { "widget.config.luau": 'return { { name = "a" }, "b" }' } }),
			),
		).rejects.toThrow(/^Config at index 1 of .+ must export a config object$/u);
	});
});
