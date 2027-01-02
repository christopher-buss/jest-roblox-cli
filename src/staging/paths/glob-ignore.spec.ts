import { describe, it } from "vitest";

import {
	createIgnoreMatcher,
	readDeclaredGlobIgnorePaths,
	readGlobIgnorePaths,
	withReplacedConfigs,
} from "./glob-ignore.ts";

describe("glob-ignore", () => {
	describe(readGlobIgnorePaths, () => {
		it("should read the declared strings and drop everything else", ({ expect }) => {
			expect.assertions(1);

			expect(
				readGlobIgnorePaths({ globIgnorePaths: ["out/**", 7, null, "src/*"] }),
			).toStrictEqual(["out/**", "src/*"]);
		});

		it("should answer none for a project that declares no list", ({ expect }) => {
			expect.assertions(1);

			expect(readGlobIgnorePaths({})).toStrictEqual([]);
		});
	});

	describe(readDeclaredGlobIgnorePaths, () => {
		it("should tell a declared empty list apart from no list", ({ expect }) => {
			expect.assertions(2);

			expect(readDeclaredGlobIgnorePaths({ globIgnorePaths: [] })).toStrictEqual([]);
			expect(readDeclaredGlobIgnorePaths({})).toBeUndefined();
		});
	});

	describe(withReplacedConfigs, () => {
		it("should keep the declared list as is when no config is replaced", ({ expect }) => {
			expect.assertions(2);

			const declared = ["**/*.txt"];

			expect(withReplacedConfigs(declared, [])).toBe(declared);
			expect(withReplacedConfigs(undefined, [])).toBeUndefined();
		});

		it("should append each replaced config once after the declared patterns", ({ expect }) => {
			expect.assertions(2);

			expect(
				withReplacedConfigs(["**/*.txt"], ["/a/jest.config.luau", "/a/jest.config.luau"]),
			).toStrictEqual(["**/*.txt", "/a/jest.config.luau"]);
			expect(withReplacedConfigs(undefined, ["/a/jest.config.lua"])).toStrictEqual([
				"/a/jest.config.lua",
			]);
		});
	});

	describe(createIgnoreMatcher, () => {
		it("should never build a matcher for a project that drops nothing", ({ expect }) => {
			expect.assertions(2);

			const matcher = createIgnoreMatcher([]);

			expect(matcher("D:/repo/out/thing.luau")).toBeFalse();
			expect(matcher).toBe(createIgnoreMatcher([]));
		});

		it("should match a declared pattern with and without the drive letter", ({ expect }) => {
			expect.assertions(3);

			const matcher = createIgnoreMatcher(["**/out/**"]);

			expect(matcher("D:\\repo\\out\\thing.luau")).toBeTrue();
			expect(matcher("/repo/out/thing.luau")).toBeTrue();
			expect(matcher("/repo/src/thing.luau")).toBeFalse();
		});

		it("should match a drive-anchored pattern only through the drive-letter spelling", ({
			expect,
		}) => {
			expect.assertions(3);

			const matcher = createIgnoreMatcher(["D:/repo/out/**"]);

			expect(matcher("D:\\repo\\out\\thing.luau")).toBeTrue();
			expect(matcher("d:\\repo\\out\\thing.luau")).toBeTrue();
			expect(matcher("/repo/out/thing.luau")).toBeFalse();
		});

		it("should match a drive-free pattern against a path that carries a drive letter", ({
			expect,
		}) => {
			expect.assertions(2);

			const matcher = createIgnoreMatcher(["/repo/out/**"]);

			expect(matcher("D:\\repo\\out\\thing.luau")).toBeTrue();
			expect(matcher("D:\\repo\\src\\thing.luau")).toBeFalse();
		});

		it("should match a path through a dot-directory", ({ expect }) => {
			expect.assertions(1);

			expect(createIgnoreMatcher(["**/out/**"])("/repo/.cache/out/thing.luau")).toBeTrue();
		});
	});
});
