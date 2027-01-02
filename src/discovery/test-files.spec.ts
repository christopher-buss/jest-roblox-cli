import { describe, it } from "vitest";

import { classifyTestFiles, filterByTestPathPattern } from "./test-files.ts";

describe("test-files", () => {
	describe(classifyTestFiles, () => {
		const files = ["a.spec.ts", "b.spec-d.ts", "c.test-d.ts", "d.test.ts"];

		it("should exclude type test files from runtime even when typecheck is off", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(classifyTestFiles(files, { enabled: false, only: false })).toStrictEqual({
				runtimeFiles: ["a.spec.ts", "d.test.ts"],
				typeTestFiles: [],
			});
		});

		it("should split runtime and type test files when typecheck is on", ({ expect }) => {
			expect.assertions(1);

			expect(classifyTestFiles(files, { enabled: true, only: false })).toStrictEqual({
				runtimeFiles: ["a.spec.ts", "d.test.ts"],
				typeTestFiles: ["b.spec-d.ts", "c.test-d.ts"],
			});
		});

		it("should classify luau type test files as type tests", ({ expect }) => {
			expect.assertions(1);

			const luauFiles = ["a.spec.luau", "b.spec-d.luau", "c.test-d.luau"];

			expect(classifyTestFiles(luauFiles, { enabled: true, only: false })).toStrictEqual({
				runtimeFiles: ["a.spec.luau"],
				typeTestFiles: ["b.spec-d.luau", "c.test-d.luau"],
			});
		});

		it("should return no runtime files when typecheckOnly is set", ({ expect }) => {
			expect.assertions(1);

			expect(classifyTestFiles(files, { enabled: true, only: true })).toStrictEqual({
				runtimeFiles: [],
				typeTestFiles: ["b.spec-d.ts", "c.test-d.ts"],
			});
		});
	});

	describe(filterByTestPathPattern, () => {
		it("should match paths without regard to case, as Jest does", ({ expect }) => {
			expect.assertions(1);

			expect(
				filterByTestPathPattern(["src/foo.spec.ts", "src/bar.spec.ts"], "Foo"),
			).toStrictEqual(["src/foo.spec.ts"]);
		});
	});
});
