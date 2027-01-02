import { type } from "arktype";
import { describe, it } from "vitest";

import { type ConfigValue, isConfigRecord, parseConfigValue } from "./config-value.ts";

describe("config-value", () => {
	describe(isConfigRecord, () => {
		it.for<[ConfigValue, boolean]>([
			[{ a: 1 }, true],
			[[1], false],
			[null, false],
			["text", false],
			[() => 1, false],
		])("should tell whether %o is a record", ([value, expected], { expect }) => {
			expect.assertions(1);

			expect(isConfigRecord(value)).toBe(expected);
		});
	});

	describe(parseConfigValue, () => {
		it("should accept nested literals, lists and functions", ({ expect }) => {
			expect.assertions(1);

			const value = { list: [1, "two", { three: true }], merge: () => [], none: null };

			expect(parseConfigValue(value)).toStrictEqual(value);
		});

		it("should refuse a symbol", ({ expect }) => {
			expect.assertions(1);

			expect(parseConfigValue({ key: Symbol("key") })).toBeInstanceOf(type.errors);
		});
	});
});
