import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { isRojoTreeNode } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import { type } from "arktype";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import { stagedProjectSchema } from "#test/helpers/unit/staged-project.ts";
import { applyJestPatches, hashJestPatches } from "./jest-patches.ts";

const patchedProjectSchema = stagedProjectSchema.and(type({ "globIgnorePaths?": "string[]" }));

const REPO = path.resolve("/repo");
const PROJECT_DIRECTORY = path.join(REPO, "cache");
const SHADOW = path.join(PROJECT_DIRECTORY, "jest-patches");

const ORIGINAL = "local Circus = {}\nCircus.fast = false\nreturn Circus\n";
const PATCHED = "local Circus = {}\nCircus.fast = true\nreturn Circus\n";

const CIRCUS_PATCH = {
	path: "@rbxts-js/jest-circus/jest-circus@3.21.0-ts.2.patch",
	text: [
		"diff --git a/src/init.lua b/src/init.lua",
		"--- a/src/init.lua",
		"+++ b/src/init.lua",
		"@@ -1,3 +1,3 @@",
		" local Circus = {}",
		"-Circus.fast = false",
		"+Circus.fast = true",
		" return Circus",
		"",
	].join("\n"),
};

function repository(relative: string): string {
	return path.join(REPO, relative);
}

function project(tree: RojoTreeNode, extra: Record<string, unknown> = {}): string {
	return JSON.stringify({ name: "place", ...extra, tree });
}

function stage(files: Record<string, string>, tree: RojoTreeNode) {
	const memory = createMemoryFileSystem(
		Object.fromEntries(Object.entries(files).map(([file, text]) => [repository(file), text])),
	);
	function run(): typeof patchedProjectSchema.infer {
		return patchedProjectSchema.assert(
			JSON.parse(
				applyJestPatches({
					fileSystem: memory.fileSystem,
					patches: [CIRCUS_PATCH],
					projectDirectory: PROJECT_DIRECTORY,
					projectJson: project(tree),
					shadowDirectory: SHADOW,
				}),
			),
		);
	}

	function read(file: string): string {
		return memory.volume.readFileSync(path.resolve(PROJECT_DIRECTORY, file), "utf-8");
	}

	return { memory, read, run };
}

function at(node: RojoTreeNode, ...keys: Array<string>): RojoTreeNode {
	return keys.reduce((current, key) => {
		const child = current[key];
		assert(isRojoTreeNode(child), `expected a node at ${key}`);
		return child;
	}, node);
}

function mountOf(node: RojoTreeNode): string {
	assert(typeof node.$path === "string", "expected a string $path");
	return node.$path;
}

describe("jest-patches", () => {
	describe(applyJestPatches, () => {
		it("should mount a patched copy of an npm package beside its untouched siblings", ({
			expect,
		}) => {
			expect.assertions(4);

			const { read, run } = stage(
				{
					"node_modules/@rbxts-js/expect/src/init.lua": "return {}\n",
					"node_modules/@rbxts-js/jest-circus/src/init.lua": ORIGINAL,
				},
				{ $className: "DataModel", Jest: { $path: repository("node_modules/@rbxts-js") } },
			);
			const { tree } = run();
			const jest = at(tree, "Jest");

			expect(read(path.join(mountOf(at(jest, "jest-circus")), "src/init.lua"))).toBe(PATCHED);
			expect(mountOf(at(jest, "expect"))).toBe(
				repository("node_modules/@rbxts-js/expect").replaceAll("\\", "/"),
			);
			expect(mountOf(jest).startsWith(SHADOW.replaceAll("\\", "/"))).toBe(true);
			expect(read(repository("node_modules/@rbxts-js/jest-circus/src/init.lua"))).toBe(
				ORIGINAL,
			);
		});

		it("should name each patched copy after its package and contents", ({ expect }) => {
			expect.assertions(3);

			const file = "vendor/jest-circus/src/init.lua";
			const { memory, run } = stage(
				{ [file]: ORIGINAL },
				{ $className: "DataModel", Circus: { $path: repository("vendor/jest-circus") } },
			);
			const first = mountOf(at(run().tree, "Circus"));

			expect(path.posix.basename(first)).toMatch(/^jest-circus-[\da-f]{12}$/);
			expect(mountOf(at(run().tree, "Circus"))).toBe(first);

			memory.volume.writeFileSync(repository(file), `${ORIGINAL}-- changed\n`);

			expect(mountOf(at(run().tree, "Circus"))).not.toBe(first);
		});

		it("should add the files a patch creates to the patched copy", ({ expect }) => {
			expect.assertions(2);

			const memory = createMemoryFileSystem({
				[repository("node_modules/@rbxts-js/jest-circus/src/init.lua")]: ORIGINAL,
			});
			const staged = patchedProjectSchema.assert(
				JSON.parse(
					applyJestPatches({
						fileSystem: memory.fileSystem,
						patches: [
							{
								path: CIRCUS_PATCH.path,
								text: [
									CIRCUS_PATCH.text,
									"diff --git a/src/yield.lua b/src/yield.lua",
									"new file mode 100644",
									"index 0000000..3333333",
									"--- /dev/null",
									"+++ b/src/yield.lua",
									"@@ -0,0 +1,2 @@",
									"+local Yield = {}",
									"+return Yield",
									"",
								].join("\n"),
							},
						],
						projectDirectory: PROJECT_DIRECTORY,
						projectJson: project({
							$className: "DataModel",
							Jest: { $path: repository("node_modules/@rbxts-js") },
						}),
						shadowDirectory: SHADOW,
					}),
				),
			);
			const circus = mountOf(at(staged.tree, "Jest", "jest-circus"));
			function read(file: string): string {
				return memory.volume.readFileSync(
					path.resolve(PROJECT_DIRECTORY, circus, file),
					"utf-8",
				);
			}

			expect(read("src/init.lua")).toBe(PATCHED);
			expect(read("src/yield.lua")).toBe("local Yield = {}\nreturn Yield\n");
		});

		it("should reach a Wally package through its _Index folder", ({ expect }) => {
			expect.assertions(2);

			const index = "Packages/_Index/jsdotlua_jest-circus@3.10.0";
			const { read, run } = stage(
				{
					[`${index}/jest-circus/src/init.lua`]: ORIGINAL,
					"Packages/JestCircus.lua": "return require(script.Parent._Index)\n",
				},
				{ $className: "DataModel", Packages: { $path: repository("Packages") } },
			);
			const { tree } = run();
			const circus = at(
				tree,
				"Packages",
				"_Index",
				"jsdotlua_jest-circus@3.10.0",
				"jest-circus",
			);

			expect(read(path.join(mountOf(circus), "src/init.lua"))).toBe(PATCHED);
			expect(read(path.join(mountOf(at(tree, "Packages")), "JestCircus.lua"))).toBe(
				"return require(script.Parent._Index)\n",
			);
		});

		it("should patch a vendored package mounted under its PascalCase name", ({ expect }) => {
			expect.assertions(1);

			const { read, run } = stage(
				{ "vendor/JestCircus/src/init.lua": ORIGINAL },
				{ $className: "DataModel", JestCircus: { $path: repository("vendor/JestCircus") } },
			);
			const { tree } = run();

			expect(read(path.join(mountOf(at(tree, "JestCircus")), "src/init.lua"))).toBe(PATCHED);
		});

		it("should patch a package a nested project mounts below its root", ({ expect }) => {
			expect.assertions(2);

			const { read, run } = stage(
				{
					"node_modules/@rbxts-js.project.json": project(
						{ $className: "Folder", JestCircus: { $path: "store/jest-circus" } },
						{ globIgnorePaths: ["**/package.json"] },
					),
					"node_modules/store/jest-circus/default.project.json": project({
						$path: "src",
					}),
					"node_modules/store/jest-circus/src/init.lua": ORIGINAL,
				},
				{
					$className: "DataModel",
					Jest: { $path: repository("node_modules/@rbxts-js.project.json") },
				},
			);
			const result = run();

			expect(
				read(path.join(mountOf(at(result.tree, "Jest", "JestCircus")), "init.lua")),
			).toBe(PATCHED);
			expect(result.globIgnorePaths).toStrictEqual(["**/package.json"]);
		});

		it("should patch every copy of a package in the tree", ({ expect }) => {
			expect.assertions(2);

			const { read, run } = stage(
				{ "a/jest-circus/src/init.lua": ORIGINAL, "b/jest-circus/src/init.lua": ORIGINAL },
				{
					$className: "DataModel",
					A: { $path: repository("a/jest-circus") },
					B: { $path: repository("b/jest-circus") },
				},
			);
			const { tree } = run();

			expect(read(path.join(mountOf(at(tree, "A")), "src/init.lua"))).toBe(PATCHED);
			expect(read(path.join(mountOf(at(tree, "B")), "src/init.lua"))).toBe(PATCHED);
		});

		it("should stop with the patch, file and hunk when a hunk does not apply", ({ expect }) => {
			expect.assertions(2);

			const { run } = stage(
				{ "vendor/jest-circus/src/init.lua": "local Circus = {}\nreturn Circus\n" },
				{ $className: "DataModel", Circus: { $path: repository("vendor/jest-circus") } },
			);

			expect(run).toThrow(
				expect.objectContaining({
					hint: "The Jest Patches target one Jest release. Install that release, or turn jestPatches off.",
				}),
			);
			expect(run).toThrow(
				`jestPatches: patch ${CIRCUS_PATCH.path} does not apply to ${repository("vendor/jest-circus/src/init.lua")} at hunk "@@ -1,3 +1,3 @@".`,
			);
		});

		it("should stop naming the package when the tree holds no copy of it", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({
				[repository("src/timers/init.lua")]: "",
			});

			expect(() => {
				return applyJestPatches({
					fileSystem,
					patches: [
						{
							path: CIRCUS_PATCH.path,
							text: `${CIRCUS_PATCH.text}${CIRCUS_PATCH.text.replaceAll("init.lua", "run.lua")}`,
						},
					],
					projectDirectory: PROJECT_DIRECTORY,
					projectJson: project({ Source: { $path: repository("src") } }),
					shadowDirectory: SHADOW,
				});
			}).toThrow(
				expect.objectContaining({
					hint: "Mount the package as source files in the Rojo project, or turn jestPatches off.",
					message: `jestPatches: no folder named "jest-circus" or "JestCircus" in the Rojo tree holds src/init.lua, src/run.lua (patch ${CIRCUS_PATCH.path}).`,
				}),
			);
		});
	});

	describe("applyJestPatches project shape", () => {
		it("should stop when the project has no tree", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			expect(() => {
				return applyJestPatches({
					fileSystem,
					patches: [CIRCUS_PATCH],
					projectDirectory: PROJECT_DIRECTORY,
					projectJson: '{"name":"place"}',
					shadowDirectory: SHADOW,
				});
			}).toThrow(
				expect.objectContaining({
					hint: "Give the Rojo project a tree, or turn jestPatches off.",
					message: "jestPatches: the Rojo project has no tree to patch.",
				}),
			);
		});

		it("should stop naming the Rojo project when its ignores are invalid", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({
				[repository("jest-circus/src/init.lua")]: ORIGINAL,
			});

			expect(() => {
				return applyJestPatches({
					fileSystem,
					patches: [CIRCUS_PATCH],
					projectDirectory: PROJECT_DIRECTORY,
					projectJson: project(
						{ Circus: { $path: repository("jest-circus") } },
						{ globIgnorePaths: "**/*.md" },
					),
					shadowDirectory: SHADOW,
				});
			}).toThrow("jestPatches: the Rojo project has invalid globIgnorePaths: ");
		});

		it("should add no ignores when the project declares none", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({
				[repository("jest-circus/src/init.lua")]: ORIGINAL,
			});
			const patched = applyJestPatches({
				fileSystem,
				patches: [CIRCUS_PATCH],
				projectDirectory: PROJECT_DIRECTORY,
				projectJson: project({ Circus: { $path: repository("jest-circus") } }),
				shadowDirectory: SHADOW,
			});

			expect(JSON.parse(patched)).not.toHaveProperty("globIgnorePaths");
		});

		it("should keep the ignores the project declares", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({
				[repository("jest-circus/src/init.lua")]: ORIGINAL,
			});
			const patched = applyJestPatches({
				fileSystem,
				patches: [CIRCUS_PATCH],
				projectDirectory: PROJECT_DIRECTORY,
				projectJson: project(
					{ Circus: { $path: repository("jest-circus") } },
					{ globIgnorePaths: ["**/*.md"] },
				),
				shadowDirectory: SHADOW,
			});

			expect(patchedProjectSchema.assert(JSON.parse(patched)).globIgnorePaths).toStrictEqual([
				"**/*.md",
			]);
		});
	});

	describe(hashJestPatches, () => {
		it("should change when a patch changes", ({ expect }) => {
			expect.assertions(1);

			const other = { path: "@rbxts-js/expect/expect@1.patch", text: "x" };

			expect(hashJestPatches([CIRCUS_PATCH, { ...other, text: "y" }])).not.toBe(
				hashJestPatches([CIRCUS_PATCH, other]),
			);
		});
	});
});
