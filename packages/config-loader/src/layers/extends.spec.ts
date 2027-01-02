import * as path from "node:path";
import { describe, it } from "vitest";

import { extendsList, resolveExtends } from "./extends.ts";

const FILE = path.resolve("/project/widget.config.luau");

const NO_PACKAGES = { resolvePackage: (): string | undefined => undefined };

describe("extends", () => {
	describe(extendsList, () => {
		it("should read no entry from a file without extends", ({ expect }) => {
			expect.assertions(1);

			expect(extendsList({ file: FILE, layer: {} })).toStrictEqual([]);
		});

		it("should read no entry from an empty Luau extends table", ({ expect }) => {
			expect.assertions(1);

			expect(extendsList({ file: FILE, layer: { extends: {} } })).toStrictEqual([]);
		});

		it("should read one path or a list of paths", ({ expect }) => {
			expect.assertions(2);

			expect(extendsList({ file: FILE, layer: { extends: "./a" } })).toStrictEqual(["./a"]);
			expect(extendsList({ file: FILE, layer: { extends: ["./a", "b"] } })).toStrictEqual([
				"./a",
				"b",
			]);
		});

		it.for([1, { base: "./a.luau" }, ["./a", 2]])(
			"should refuse extends set to %j",
			(value, { expect }) => {
				expect.assertions(1);

				expect(() => extendsList({ file: FILE, layer: { extends: value } })).toThrow(
					`${FILE} sets extends to something that is not a path or a list of paths.`,
				);
			},
		);
	});

	describe(resolveExtends, () => {
		it("should resolve a relative path from the file's folder", ({ expect }) => {
			expect.assertions(1);

			expect(resolveExtends({ entry: "./base", from: FILE }, NO_PACKAGES)).toBe(
				path.resolve("/project/base"),
			);
		});

		it("should keep an absolute path", ({ expect }) => {
			expect.assertions(1);

			const absolute = path.resolve("/elsewhere/base.ts");

			expect(resolveExtends({ entry: absolute, from: FILE }, NO_PACKAGES)).toBe(absolute);
		});

		it("should resolve a package specifier from the file", ({ expect }) => {
			expect.assertions(1);

			expect(
				resolveExtends(
					{ entry: "preset", from: FILE },
					{ resolvePackage: (entry, from) => `${entry}@${from}` },
				),
			).toBe(`preset@${FILE}`);
		});
	});
});
