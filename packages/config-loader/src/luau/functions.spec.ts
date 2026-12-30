import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { type } from "arktype";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import type { ConfigFunction, ConfigValue } from "../config-value.ts";
import type { LutePorts } from "../ports.ts";
import { luauFunctionsOf, placeLuauFunctions, resolveLuauFunctionsAsync } from "./functions.ts";

const CONFIG_FILE = path.resolve("/project/widget.config.luau");
const TEMPORARY_DIRECTORY = path.resolve("/temporary");

const schema = type({ "options?": { "tags?": "string[]" }, "roots?": "string[]" }).internal;

type Callback = (error: Error | null, stdout: string, stderr: string) => void;

function portsReplying(stdout: string, calls: Array<string> = []): LutePorts {
	const { fileSystem } = createMemoryFileSystem({ [path.join(TEMPORARY_DIRECTORY, "keep")]: "" });
	return {
		childProcess: fromAny({
			// eslint-disable-next-line better-max-params/better-max-params -- fakes the Node execFile signature.
			execFile: (
				_binary: string,
				args: Array<string>,
				_options: unknown,
				callback: Callback,
			) => {
				calls.push(fileSystem.readFileSync(args[3]!, "utf-8"));
				callback(null, stdout, "");
				return {};
			},
		}),
		fileSystem,
		temporaryDirectory: TEMPORARY_DIRECTORY,
	};
}

function childOf(value: ConfigValue, key: number | string): ConfigValue {
	assert(typeof value === "object" && value !== null, "expected a table");
	return Array.isArray(value) ? value[Number(key)] : value[String(key)];
}

function functionAt(value: ConfigValue, ...keys: Array<number | string>): ConfigFunction {
	const found = keys.reduce(childOf, value);
	assert(typeof found === "function", `expected a function at ${keys.join(".")}`);
	return found;
}

describe("functions", () => {
	describe(placeLuauFunctions, () => {
		it("should put a function at each key path, a list index counted from 1", ({ expect }) => {
			expect.assertions(2);

			const placed = placeLuauFunctions(
				[{ name: "a" }, { name: "b", options: {} }],
				[[2, "options", "tags"]],
			);

			expect(childOf(placed, 0)).toStrictEqual({ name: "a" });
			expect(() => functionAt(placed, 1, "options", "tags")(undefined)).toThrow(
				"The Luau function value at [2].options.tags was never called.",
			);
		});

		it("should name a record key path when its function is called", ({ expect }) => {
			expect.assertions(1);

			const placed = placeLuauFunctions({}, [["roots"]]);

			expect(() => functionAt(placed, "roots")(undefined)).toThrow(
				"The Luau function value at roots was never called.",
			);
		});
	});

	describe(luauFunctionsOf, () => {
		it("should keep the key paths under the prefix", ({ expect }) => {
			expect.assertions(2);

			const paths = [
				[1, "roots"],
				[2, "roots"],
			];

			expect(luauFunctionsOf({ configFile: CONFIG_FILE, paths, prefix: [2] })).toStrictEqual({
				configFile: CONFIG_FILE,
				paths: [[2, "roots"]],
				prefix: [2],
			});
			expect(luauFunctionsOf({ configFile: CONFIG_FILE, paths: [] })).toBeUndefined();
		});
	});

	describe(resolveLuauFunctionsAsync, () => {
		it("should call each function with the value below it and replace it with the result", async ({
			expect,
		}) => {
			expect.assertions(2);

			const calls: Array<string> = [];
			const ports = portsReplying(
				'<<config-loader:luau-config-value>>[{"value":["kept"]},{"value":{}}]\n',
				calls,
			);

			const resolved = await resolveLuauFunctionsAsync(
				{
					below: { options: 3, roots: ["kept", "dropped"] },
					functions: {
						configFile: CONFIG_FILE,
						paths: [
							[1, "roots"],
							[1, "options", "tags"],
						],
						prefix: [1],
					},
					layer: { name: "a", options: { tags: () => [] }, roots: () => [] },
				},
				{ binary: { path: "lute", setting: "WIDGET_LUTE_PATH" }, ports, schema },
			);

			expect(JSON.parse(calls[0]!)).toStrictEqual([
				{ below: ["kept", "dropped"], path: [1, "roots"] },
				{ path: [1, "options", "tags"] },
			]);

			expect([
				resolved["name"],
				functionAt(resolved, "roots")(undefined),
				functionAt(resolved, "options", "tags")(undefined),
			]).toStrictEqual(["a", ["kept"], []]);
		});
	});
});
