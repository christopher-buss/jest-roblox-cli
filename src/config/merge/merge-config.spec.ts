import { describe, it } from "vitest";

import type { ConfigInput } from "../define-config.ts";
import { mergeConfig } from "./merge-config.ts";

describe(mergeConfig, () => {
	it("should merge nested records with the override winning on primitives", ({ expect }) => {
		expect.assertions(1);

		const merged = mergeConfig(
			{ backend: "studio", test: { testTimeout: 1000, verbose: true } },
			{ test: { testTimeout: 5000 }, timeout: 30 },
		);

		expect(merged).toStrictEqual({
			backend: "studio",
			test: { testTimeout: 5000, verbose: true },
			timeout: 30,
		});
	});

	it("should join arrays with the defaults first", ({ expect }) => {
		expect.assertions(1);

		const merged = mergeConfig(
			{ test: { setupFiles: ["a.luau"] } },
			{ test: { setupFiles: ["b.luau"] } },
		);

		expect(merged.test!.setupFiles).toStrictEqual(["a.luau", "b.luau"]);
	});

	it("should keep the default when the override is undefined", ({ expect }) => {
		expect.assertions(1);

		const overrides: ConfigInput = {};
		Object.defineProperty(overrides, "timeout", { enumerable: true, value: undefined });
		const merged = mergeConfig({ timeout: 10 }, overrides);

		expect(merged.timeout).toBe(10);
	});

	it("should replace the default array with a merger function override", ({ expect }) => {
		expect.assertions(1);

		function merger(defaults: Array<string>): Array<string> {
			return defaults;
		}

		const merged = mergeConfig(
			{ test: { setupFiles: ["a.luau"] } },
			{ test: { setupFiles: merger } },
		);

		expect(merged.test!.setupFiles).toBe(merger);
	});

	it("should replace a default merger function with an array override", ({ expect }) => {
		expect.assertions(1);

		function merger(defaults: Array<string>): Array<string> {
			return defaults;
		}

		const merged = mergeConfig(
			{ test: { setupFiles: merger } },
			{ test: { setupFiles: ["a.luau"] } },
		);

		expect(merged.test!.setupFiles).toStrictEqual(["a.luau"]);
	});

	it("should not call a getter in the defaults while merging", ({ expect }) => {
		expect.assertions(2);

		let reads = 0;
		const defaults = {
			get backend() {
				reads += 1;
				return "studio" as const;
			},
		} satisfies ConfigInput;

		const merged = mergeConfig(defaults, { timeout: 5 });

		expect(reads).toBe(0);
		expect(merged.backend).toBe("studio");
	});

	it("should let an override getter replace the default value lazily", ({ expect }) => {
		expect.assertions(2);

		let reads = 0;
		const merged = mergeConfig(
			{ backend: "open-cloud" },
			{
				get backend() {
					reads += 1;
					return "studio" as const;
				},
			},
		);

		expect(reads).toBe(0);
		expect(merged.backend).toBe("studio");
	});

	it("should let a plain override replace a default getter", ({ expect }) => {
		expect.assertions(1);

		const merged = mergeConfig(
			{
				get backend() {
					return "open-cloud" as const;
				},
			},
			{ backend: "studio" },
		);

		expect(merged.backend).toBe("studio");
	});

	it("should leave both inputs unchanged", ({ expect }) => {
		expect.assertions(2);

		const defaults = { test: { setupFiles: ["a.luau"] } };
		const overrides = { test: { setupFiles: ["b.luau"] } };
		mergeConfig(defaults, overrides);

		expect(defaults).toStrictEqual({ test: { setupFiles: ["a.luau"] } });
		expect(overrides).toStrictEqual({ test: { setupFiles: ["b.luau"] } });
	});

	it("should keep the default when the override is null", ({ expect }) => {
		expect.assertions(1);

		const overrides: ConfigInput = {};
		Object.defineProperty(overrides, "timeout", { enumerable: true, value: null });
		const merged = mergeConfig({ timeout: 10 }, overrides);

		expect(merged.timeout).toBe(10);
	});

	it("should wrap a non-array override and join it after the default array", ({ expect }) => {
		expect.assertions(1);

		const test = {};
		Object.defineProperty(test, "setupFiles", { enumerable: true, value: "b.luau" });
		const merged = mergeConfig({ test: { setupFiles: ["a.luau"] } }, { test });

		expect(merged.test!.setupFiles).toStrictEqual(["a.luau", "b.luau"]);
	});

	it("should wrap a non-array default and join it before the override array", ({ expect }) => {
		expect.assertions(1);

		const test = {};
		Object.defineProperty(test, "setupFiles", {
			configurable: true,
			enumerable: true,
			value: "a.luau",
		});
		const merged = mergeConfig({ test }, { test: { setupFiles: ["b.luau"] } });

		expect(merged.test!.setupFiles).toStrictEqual(["a.luau", "b.luau"]);
	});

	it("should take an override array as is when the default has no value", ({ expect }) => {
		expect.assertions(1);

		const merged = mergeConfig({ test: {} }, { test: { setupFiles: ["b.luau"] } });

		expect(merged.test!.setupFiles).toStrictEqual(["b.luau"]);
	});

	it("should replace a string default with an override record", ({ expect }) => {
		expect.assertions(1);

		const merged = mergeConfig(
			{ test: { displayName: "unit" } },
			{ test: { displayName: { name: "unit", color: "blue" } } },
		);

		expect(merged.test!.displayName).toStrictEqual({ name: "unit", color: "blue" });
	});

	it("should leave merged values writable and configurable", ({ expect }) => {
		expect.assertions(1);

		const merged = mergeConfig({ timeout: 10 }, { timeout: 20 });

		expect(Object.getOwnPropertyDescriptor(merged, "timeout")).toStrictEqual({
			configurable: true,
			enumerable: true,
			value: 20,
			writable: true,
		});
	});
});
