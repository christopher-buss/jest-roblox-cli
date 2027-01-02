import * as path from "node:path";
import { describe, it } from "vitest";

import {
	ERROR_SENTINEL,
	FUNCTIONS_SENTINEL,
	readCallResults,
	readEvaluation,
	VALUE_SENTINEL,
} from "./bootstrap-output.ts";

const CONFIG_FILE = path.resolve("/project/widget.config.luau");

function outputOf(stdout: string) {
	return { configFile: CONFIG_FILE, run: { error: null, stderr: "", stdout } };
}

describe("bootstrap-output", () => {
	describe(readEvaluation, () => {
		it("should read the key paths that hold a function value", ({ expect }) => {
			expect.assertions(1);

			expect(
				readEvaluation(
					outputOf(
						`${FUNCTIONS_SENTINEL}[["roots"],[1,"options","depth"]]\n${VALUE_SENTINEL}{"label":"x"}\n`,
					),
				),
			).toStrictEqual({
				functions: [["roots"], [1, "options", "depth"]],
				value: { label: "x" },
			});
		});

		it("should name the file when the key path line is not a list of key paths", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				return readEvaluation(
					outputOf(`${FUNCTIONS_SENTINEL}[true]\n${VALUE_SENTINEL}{}\n`),
				);
			}).toThrow(
				`Luau config ${CONFIG_FILE} gave lute output that is not a list of key paths: `,
			);
		});

		it("should name the key path of a function inside a list", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return readEvaluation(
					outputOf(
						`${ERROR_SENTINEL}{"kind":"list-function","path":["roots",2],"type":"a function"}`,
					),
				);
			}).toThrow(
				`Luau config ${CONFIG_FILE} holds a function inside a list at roots[2]. A function value can sit only at a record key.`,
			);
		});

		it("should refuse a config that returns a function", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return readEvaluation(outputOf(`${ERROR_SENTINEL}{"kind":"root-function"}`));
			}).toThrow(
				new Error(
					`Luau config ${CONFIG_FILE} returns a function. Return a table, and put a function value at a key of it.`,
				),
			);
		});
	});

	describe(readCallResults, () => {
		it("should read each call's result in call order", ({ expect }) => {
			expect.assertions(1);

			expect(
				readCallResults(outputOf(`${VALUE_SENTINEL}[{"value":["a"]},{},{"value":{}}]\n`)),
			).toStrictEqual([["a"], undefined, {}]);
		});

		it("should name the file and the key path of a function that fails", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return readCallResults(
					outputOf(
						`${ERROR_SENTINEL}{"kind":"call","message":"config.luau:3: boom\\n","path":["test","roots"]}`,
					),
				);
			}).toThrow(
				new Error(
					`Luau config ${CONFIG_FILE} failed in lute at test.roots: config.luau:3: boom`,
				),
			);
		});

		it("should take a value printed after an error", ({ expect }) => {
			expect.assertions(1);

			expect(
				readCallResults(
					outputOf(
						`${ERROR_SENTINEL}{"kind":"evaluate","message":"early"}\n${VALUE_SENTINEL}[{"value":1}]\n`,
					),
				),
			).toStrictEqual([1]);
		});

		it("should take an error printed after the value", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return readCallResults(
					outputOf(
						`${VALUE_SENTINEL}[]\n${ERROR_SENTINEL}{"kind":"evaluate","message":"late"}\n`,
					),
				);
			}).toThrow(`Luau config ${CONFIG_FILE} failed in lute: late`);
		});
	});
});
