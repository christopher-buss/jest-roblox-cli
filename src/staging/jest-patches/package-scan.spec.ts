import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";
import { describe, it, vi } from "vitest";

import { ConfigError } from "../../config/errors.ts";
import { childNodes, isWithin, mountOf, scanPackages } from "./package-scan.ts";

const REPO = path.resolve("/repo");
const CIRCUS = { name: "jest-circus", files: ["src/init.lua"] };

function repository(relative: string): string {
	return path.join(REPO, relative);
}

function scan(files: Record<string, string>, tree: RojoTreeNode) {
	const memory = createMemoryFileSystem(
		Object.fromEntries(Object.entries(files).map(([file, text]) => [repository(file), text])),
	);
	return {
		memory,
		result: () => {
			return scanPackages({
				fileSystem: memory.fileSystem,
				projectDirectory: REPO,
				targets: [CIRCUS],
				tree,
			});
		},
	};
}

describe("package-scan", () => {
	describe(scanPackages, () => {
		it("should find a package by its kebab or PascalCase folder name", ({ expect }) => {
			expect.assertions(1);

			const { result } = scan(
				{ "a/jest-circus/src/init.lua": "", "b/JestCircus/src/init.lua": "" },
				{ A: { $path: "a" }, B: { $path: { optional: "b" } } },
			);

			expect(result().roots.get("jest-circus")).toStrictEqual(
				new Set([repository("a/jest-circus"), repository("b/JestCircus")]),
			);
		});

		it("should skip a folder whose name differs from both spellings", ({ expect }) => {
			expect.assertions(1);

			const { result } = scan(
				{ "a/jest_circus/src/init.lua": "", "b/jestCircus/src/init.lua": "" },
				{ A: { $path: "a" }, B: { $path: "b" } },
			);

			expect(result().roots.size).toBe(0);
		});

		it("should stop naming the folder and file when a copy lacks a patched file", ({
			expect,
		}) => {
			expect.assertions(3);

			const { fileSystem } = createMemoryFileSystem({
				[repository("src/jest-circus/src/init.lua")]: "",
			});
			function result() {
				return scanPackages({
					fileSystem,
					projectDirectory: REPO,
					targets: [
						{ ...CIRCUS, files: ["src/init.lua", "src/run.lua", "src/stop.lua"] },
					],
					tree: { Source: { $path: "src" } },
				});
			}

			expect(result).toThrow(ConfigError);
			expect(result).toThrow(
				`jestPatches: ${repository("src/jest-circus")} holds jest-circus but lacks src/run.lua, src/stop.lua.`,
			);
			expect(result).toThrow(
				expect.objectContaining({
					hint: "Install the Jest release the Jest Patches target, or turn jestPatches off.",
				}),
			);
		});

		it("should read no deeper below a package root as the package grows", ({ expect }) => {
			expect.assertions(1);

			function readsFor(extra: number): number {
				const files = Object.fromEntries(
					Array.from({ length: extra }, (_, index) => {
						return [`lib/jest-circus/src/deep${String(index)}/init.lua`, ""];
					}),
				);
				const { memory, result } = scan(
					{ ...files, "lib/jest-circus/src/init.lua": "" },
					{ Lib: { $path: "lib" } },
				);
				const readdir = vi.spyOn(memory.fileSystem, "readdirSync");
				result();
				return readdir.mock.calls.length;
			}

			expect(readsFor(8)).toBe(readsFor(1));
		});

		it("should read a folder two mounts share once", ({ expect }) => {
			expect.assertions(1);

			function readsFor(tree: RojoTreeNode): number {
				const { memory, result } = scan({ "lib/other/init.lua": "" }, tree);
				const readdir = vi.spyOn(memory.fileSystem, "readdirSync");
				result();
				return readdir.mock.calls.length;
			}

			expect(readsFor({ A: { $path: "lib" }, B: { $path: "lib" } })).toBe(
				readsFor({ A: { $path: "lib" } }),
			);
		});

		it("should stop when a nested project has invalid ignores", ({ expect }) => {
			expect.assertions(2);

			const { result } = scan(
				{
					"jest-circus/src/init.lua": "",
					"jest.project.json": JSON.stringify({
						globIgnorePaths: "**/package.json",
						tree: { $path: "jest-circus" },
					}),
				},
				{ Jest: { $path: "jest.project.json" } },
			);

			expect(result).toThrow(ConfigError);
			expect(result).toThrow(
				`jestPatches: ${repository("jest.project.json")} has invalid globIgnorePaths: `,
			);
		});

		it("should skip a folder of that name that holds no patched file", ({ expect }) => {
			expect.assertions(1);

			const { result } = scan(
				{ "src/jest-circus/other.lua": "" },
				{ Source: { $path: "src" } },
			);

			expect(result().roots.size).toBe(0);
		});

		it("should find the package a mount sits inside", ({ expect }) => {
			expect.assertions(1);

			const { result } = scan(
				{ "jest-circus/src/init.lua": "", "jest-circus/src/lib/init.lua": "" },
				{ Circus: { $path: "jest-circus/src/lib" } },
			);

			expect(result().roots.get("jest-circus")).toStrictEqual(
				new Set([repository("jest-circus")]),
			);
		});

		it("should inline a nested project that mounts a copy, with its ignores", ({ expect }) => {
			expect.assertions(2);

			const { result } = scan(
				{
					"jest-circus/src/init.lua": "",
					"jest.project.json": JSON.stringify({
						globIgnorePaths: ["**/package.json"],
						tree: { JestCircus: { $path: "jest-circus" } },
					}),
				},
				{ Jest: { $path: "jest.project.json" } },
			);
			const { nestedIgnores, tree } = result();

			expect(tree).toStrictEqual({ Jest: { JestCircus: { $path: "jest-circus" } } });
			expect(nestedIgnores).toStrictEqual(["**/package.json"]);
		});

		it("should inline a nested project when any of its mounts holds a copy", ({ expect }) => {
			expect.assertions(1);

			const { result } = scan(
				{
					"jest-circus/src/init.lua": "",
					"jest.project.json": JSON.stringify({
						tree: { JestCircus: { $path: "jest-circus" }, Other: { $path: "other" } },
					}),
					"other/init.lua": "",
				},
				{ Jest: { $path: "jest.project.json" } },
			);

			expect(result().tree).toStrictEqual({
				Jest: { JestCircus: { $path: "jest-circus" }, Other: { $path: "other" } },
			});
		});

		it("should leave a nested project as written beside a mount that holds a copy", ({
			expect,
		}) => {
			expect.assertions(1);

			const tree = {
				$className: "DataModel",
				Circus: { $path: "jest-circus" },
				Other: { $path: "other.project.json" },
			};
			const { result } = scan(
				{
					"jest-circus/src/init.lua": "",
					"other.project.json": JSON.stringify({ tree: { $path: "src" } }),
					"src/init.lua": "",
				},
				tree,
			);

			expect(result().tree).toStrictEqual(tree);
		});

		it("should leave a nested project that mounts no copy as written", ({ expect }) => {
			expect.assertions(1);

			const tree = { Model: { $path: "model.rbxm" }, Other: { $path: "other.project.json" } };
			const { result } = scan(
				{
					"model.rbxm": "",
					"other.project.json": JSON.stringify({ tree: { $path: "src" } }),
				},
				tree,
			);

			expect(result().tree).toStrictEqual(tree);
		});

		it("should add no ignores for a nested project that declares none", ({ expect }) => {
			expect.assertions(1);

			const { result } = scan(
				{
					"jest-circus/src/init.lua": "",
					"jest.project.json": JSON.stringify({ tree: { $path: "jest-circus" } }),
				},
				{ Jest: { $path: "jest.project.json" } },
			);

			expect(result().nestedIgnores).toStrictEqual([]);
		});

		it("should stop at a symlink that loops back to a folder it is inside", ({ expect }) => {
			expect.assertions(1);

			const { memory, result } = scan(
				{ "lib/jest-circus/src/init.lua": "" },
				{
					Lib: { $path: "lib" },
				},
			);
			memory.volume.symlinkSync(repository("lib"), repository("lib/loop"));

			expect(result().roots.get("jest-circus")).toStrictEqual(
				new Set([repository("lib/jest-circus")]),
			);
		});
	});

	describe(mountOf, () => {
		it("should read a plain, an optional, and no $path", ({ expect }) => {
			expect.assertions(3);

			expect(mountOf({ $path: "a" })).toBe("a");
			expect(mountOf({ $path: { optional: "b" } })).toBe("b");
			expect(mountOf({ $className: "Folder" })).toBeUndefined();
		});
	});

	describe(childNodes, () => {
		it("should list child instances and skip $ keys", ({ expect }) => {
			expect.assertions(1);

			expect(
				childNodes({ $path: "a", $properties: { Name: "x" }, Child: { $path: "b" } }),
			).toStrictEqual([["Child", { $path: "b" }]]);
		});
	});

	describe(isWithin, () => {
		it("should hold for the folder itself and its descendants only", ({ expect }) => {
			expect.assertions(3);

			expect(isWithin(repository("a"), repository("a"))).toBe(true);
			expect(isWithin(repository("a/b"), repository("a"))).toBe(true);
			expect(isWithin(repository("ab"), repository("a"))).toBe(false);
		});
	});
});
