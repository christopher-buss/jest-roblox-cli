import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it, vi } from "vitest";

import { contentKey, fileStamps, writeOnce } from "./shadow-copy.ts";

const ROOT = path.resolve("/root");
const TARGET = path.join(ROOT, "target");

function refuse(): never {
	throw new Error("EPERM");
}

function fillWith(fileSystem: ReturnType<typeof createMemoryFileSystem>["fileSystem"]) {
	return (directory: string): void => {
		fileSystem.mkdirSync(directory, { recursive: true });
		fileSystem.writeFileSync(path.join(directory, "file.lua"), "new");
	};
}

describe("shadow-copy", () => {
	describe(contentKey, () => {
		it("should give one key for one list and another for a changed list", ({ expect }) => {
			expect.assertions(3);

			expect(contentKey(["a", "b"])).toBe(contentKey(["a", "b"]));
			expect(contentKey(["a", "b"])).not.toBe(contentKey(["ab"]));
			expect(contentKey(["a"])).toHaveLength(12);
		});
	});

	describe(fileStamps, () => {
		it("should stamp loose files, and nested files only when recursive", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem({
				[path.join(ROOT, "a.lua")]: "a",
				[path.join(ROOT, "b.lua")]: "bb",
				[path.join(ROOT, "dir/c.lua")]: "ccc",
			});
			const loose = fileStamps(fileSystem, { directory: ROOT, isRecursive: false });
			const all = fileStamps(fileSystem, { directory: ROOT, isRecursive: true });

			expect(loose.map((stamp) => stamp.split("\0").slice(0, 2))).toStrictEqual([
				["a.lua", "1"],
				["b.lua", "2"],
			]);
			expect(all.map((stamp) => stamp.slice(0, stamp.indexOf("\0")))).toStrictEqual([
				"a.lua",
				"b.lua",
				"dir/c.lua",
			]);
		});

		it("should stamp every level below a recursive folder", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({ [path.join(ROOT, "a/b/c.lua")]: "c" });
			const stamps = fileStamps(fileSystem, { directory: ROOT, isRecursive: true });

			expect(stamps.map((stamp) => stamp.slice(0, stamp.indexOf("\0")))).toStrictEqual([
				"a/b/c.lua",
			]);
		});
	});

	describe(writeOnce, () => {
		it("should fill a new folder and move it to the target", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem({ [path.join(ROOT, "x")]: "" });
			writeOnce(fileSystem, { fill: fillWith(fileSystem), target: TARGET });

			expect(volume.readFileSync(path.join(TARGET, "file.lua"), "utf-8")).toBe("new");
			expect(volume.readdirSync(ROOT).toSorted()).toStrictEqual(["target", "x"]);
		});

		it("should keep a target that exists", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem({
				[path.join(TARGET, "file.lua")]: "old",
			});
			writeOnce(fileSystem, { fill: fillWith(fileSystem), target: TARGET });

			expect(volume.readFileSync(path.join(TARGET, "file.lua"), "utf-8")).toBe("old");
		});

		it("should remove its folder and throw when the fill fails", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem({ [path.join(ROOT, "x")]: "" });

			expect(() => {
				writeOnce(fileSystem, {
					fill: (directory) => {
						fillWith(fileSystem)(directory);
						throw new Error("hunk failed");
					},
					target: TARGET,
				});
			}).toThrow("hunk failed");
			expect(volume.readdirSync(ROOT)).toStrictEqual(["x"]);
		});

		it("should keep the target another run moved in first", ({ expect }) => {
			expect.assertions(2);

			const memory = createMemoryFileSystem({ [path.join(ROOT, "x")]: "" });
			const fileSystem = {
				...memory.fileSystem,
				renameSync: () => {
					throw new Error("ENOTEMPTY");
				},
			};
			writeOnce(fileSystem, {
				fill: (directory) => {
					fillWith(memory.fileSystem)(TARGET);
					fillWith(memory.fileSystem)(directory);
				},
				target: TARGET,
			});

			expect(memory.volume.readFileSync(path.join(TARGET, "file.lua"), "utf-8")).toBe("new");
			expect(memory.volume.readdirSync(ROOT).toSorted()).toStrictEqual(["target", "x"]);
		});

		it("should pause, then retry a rename the file system refuses for a moment", ({
			expect,
		}) => {
			expect.assertions(2);

			const memory = createMemoryFileSystem({ [path.join(ROOT, "x")]: "" });

			const renameSync = vi
				.fn<typeof memory.fileSystem.renameSync>(memory.fileSystem.renameSync)
				.mockImplementationOnce(refuse)
				.mockImplementationOnce(refuse);
			const fileSystem = { ...memory.fileSystem, renameSync };
			const started = performance.now();
			writeOnce(fileSystem, { fill: fillWith(memory.fileSystem), target: TARGET });

			expect(memory.volume.readFileSync(path.join(TARGET, "file.lua"), "utf-8")).toBe("new");
			expect(performance.now() - started).toBeGreaterThanOrEqual(40);
		});

		it("should throw when the rename keeps failing", ({ expect }) => {
			expect.assertions(2);

			const memory = createMemoryFileSystem({ [path.join(ROOT, "x")]: "" });
			const fileSystem = {
				...memory.fileSystem,
				renameSync: () => {
					throw new Error("EPERM");
				},
			};

			expect(() => {
				writeOnce(fileSystem, { fill: fillWith(memory.fileSystem), target: TARGET });
			}).toThrow("EPERM");
			expect(memory.volume.readdirSync(ROOT)).toStrictEqual(["x"]);
		});
	});
});
