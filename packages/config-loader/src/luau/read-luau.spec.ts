import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { type } from "arktype";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import type { LutePorts } from "../ports.ts";
import { readLuauConfigAsync } from "./read-luau.ts";

const CONFIG_FILE = path.resolve("/project/widget.config.luau");
const BINARY = { path: "lute", variable: "WIDGET_LUTE_PATH" };
const READ = {
	binary: BINARY,
	configFile: CONFIG_FILE,
	schema: type({ "label?": "string", "roots?": "string[]" }).internal,
};

type Callback = (error: Error | null, stdout: string, stderr: string) => void;

function portsFor(
	source: string,
	{
		calls = [],
		stdout = '\n<<config-loader:luau-config-value>>{"ran":true}\n',
	}: { calls?: Array<Array<string>>; stdout?: string } = {},
): LutePorts {
	const { fileSystem } = createMemoryFileSystem({
		[CONFIG_FILE]: source,
		[path.resolve("/temporary/keep")]: "",
	});
	return {
		childProcess: fromAny({
			// eslint-disable-next-line better-max-params/better-max-params -- fakes the Node execFile signature.
			execFile: (
				_binary: string,
				args: Array<string>,
				_options: unknown,
				callback: Callback,
			) => {
				calls.push(args);
				const isVersion = args[0] === "--version";
				callback(null, isVersion ? "1.0.1" : stdout, "");
				return {};
			},
		}),
		fileSystem,
		temporaryDirectory: path.resolve("/temporary"),
	};
}

describe(readLuauConfigAsync, () => {
	it("should read a literal config without running lute", async ({ expect }) => {
		expect.assertions(2);

		const calls: Array<Array<string>> = [];

		await expect(
			readLuauConfigAsync(
				READ,
				portsFor('return { label = "x", roots = { "a" } }', { calls }),
			),
		).resolves.toStrictEqual({ exported: { label: "x", roots: ["a"] }, functions: [] });
		expect(calls).toStrictEqual([]);
	});

	it("should run a config that is not only literals in lute", async ({ expect }) => {
		expect.assertions(2);

		const calls: Array<Array<string>> = [];

		await expect(
			readLuauConfigAsync(READ, portsFor("return { threshold = 1 + 1 }", { calls })),
		).resolves.toStrictEqual({ exported: { ran: true }, functions: [] });
		expect(calls.map(([first]) => first)).toStrictEqual(["--version", "run"]);
	});

	it("should make each empty table a list where the schema wants one", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			readLuauConfigAsync(READ, portsFor("return { { roots = {} } }")),
		).resolves.toStrictEqual({ exported: [{ roots: [] }], functions: [] });
	});

	it("should hold a function at each key path where the config holds one", async ({ expect }) => {
		expect.assertions(2);

		const read = await readLuauConfigAsync(
			READ,
			portsFor("return { roots = function(below) return below end }", {
				stdout: '<<config-loader:luau-config-functions>>[["roots"]]\n<<config-loader:luau-config-value>>{}\n',
			}),
		);

		const { exported, functions } = read;
		assert(
			typeof exported === "object" && exported !== null && !Array.isArray(exported),
			"expected a record",
		);

		expect(functions).toStrictEqual([["roots"]]);
		expect(typeof exported["roots"]).toBe("function");
	});

	it("should refuse a config that does not return a table", async ({ expect }) => {
		expect.assertions(1);

		await expect(readLuauConfigAsync(READ, portsFor("return 1"))).rejects.toThrow(
			`Luau config ${CONFIG_FILE} must return a table`,
		);
	});

	it("should name the file when it does not parse", async ({ expect }) => {
		expect.assertions(1);

		await expect(readLuauConfigAsync(READ, portsFor("return {"))).rejects.toThrow(
			`Failed to parse Luau config ${CONFIG_FILE}`,
		);
	});

	it("should list every parse error, one apart from the next", async ({ expect }) => {
		expect.assertions(1);

		const error = "Expected identifier when parsing expression, got '='";

		await expect(
			readLuauConfigAsync(READ, portsFor("local a = = 1\nlocal b = = 2\nreturn {}")),
		).rejects.toThrow(`${CONFIG_FILE}: ${error}; ${error}`);
	});
});
