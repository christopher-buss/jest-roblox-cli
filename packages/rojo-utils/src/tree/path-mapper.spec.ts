import { describe, it } from "vitest";

import { captureError } from "#test/helpers/unit/errors";
import { mapFsPathToDataModel, mapFsRootToDataModel } from "./path-mapper.ts";
import type { RojoTreeNode } from "./tree-node.ts";

function makeRojoTree(): RojoTreeNode {
	return {
		$className: "DataModel",
		ReplicatedStorage: {
			client: { $path: "out/client" },
		},
		ServerScriptService: {
			server: { $path: "out/server" },
		},
	};
}

describe("path-mapper", () => {
	describe(mapFsRootToDataModel, () => {
		it("should omit the available-path appendix when the tree has no mounts", ({ expect }) => {
			expect.assertions(1);

			const error = captureError(() => {
				mapFsRootToDataModel("missing", {});
			});

			expect(error.message).toBe("No Rojo tree mapping found for path: missing");
		});

		it("should map outDir to DataModel path via Rojo tree", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsRootToDataModel("out/client", makeRojoTree())).toBe(
				"ReplicatedStorage/client",
			);
		});

		it("should map server outDir to DataModel path", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsRootToDataModel("out/server", makeRojoTree())).toBe(
				"ServerScriptService/server",
			);
		});

		it("should handle nested tree structures", ({ expect }) => {
			expect.assertions(1);

			const nestedTree = {
				$className: "DataModel",
				ReplicatedStorage: {
					shared: {
						lib: { $path: "out/shared/lib" },
					},
				},
			} satisfies RojoTreeNode;

			expect(mapFsRootToDataModel("out/shared/lib", nestedTree)).toBe(
				"ReplicatedStorage/shared/lib",
			);
		});

		it("should handle path nested under a $path entry", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsRootToDataModel("out/client/ui", makeRojoTree())).toBe(
				"ReplicatedStorage/client/ui",
			);
		});

		it("should throw when no mapping found", ({ expect }) => {
			expect.assertions(1);

			expect(() => mapFsRootToDataModel("out/unknown", makeRojoTree())).toThrow(
				/No Rojo tree mapping found for path: out\/unknown\n\nAvailable \$path entries: out\/client, out\/server/,
			);
		});

		it("should omit available paths line when tree has no $path entries", ({ expect }) => {
			expect.assertions(1);

			const emptyTree = { $className: "DataModel" } satisfies RojoTreeNode;

			expect(() => mapFsRootToDataModel("out/foo", emptyTree)).toThrow(
				"No Rojo tree mapping found for path: out/foo",
			);
		});

		it("should strip trailing slash before lookup", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsRootToDataModel("out/client/", makeRojoTree())).toBe(
				"ReplicatedStorage/client",
			);
		});

		it("should look up source path directly for pure Luau", ({ expect }) => {
			expect.assertions(1);

			const tree = {
				$className: "DataModel",
				ReplicatedStorage: {
					shared: { $path: "shared" },
				},
			} satisfies RojoTreeNode;

			expect(mapFsRootToDataModel("shared", tree)).toBe("ReplicatedStorage/shared");
		});
	});

	describe(mapFsPathToDataModel, () => {
		it("should normalize the trailing separator on a root mount", ({ expect }) => {
			expect.assertions(2);

			expect(mapFsPathToDataModel("out/", { $path: "out/" })).toBe("");
			expect(mapFsPathToDataModel("out/value.luau", { $path: "out/" })).toBe("value");
		});

		it("should map a .luau file path to DataModel path", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsPathToDataModel("out/client/Button.luau", makeRojoTree())).toBe(
				"ReplicatedStorage/client/Button",
			);
		});

		it("should map a .lua file path to DataModel path", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsPathToDataModel("out/client/Button.lua", makeRojoTree())).toBe(
				"ReplicatedStorage/client/Button",
			);
		});

		it("should handle init.luau by mapping to parent", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsPathToDataModel("out/client/Button/init.luau", makeRojoTree())).toBe(
				"ReplicatedStorage/client/Button",
			);
		});

		it("should handle init.lua by mapping to parent", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsPathToDataModel("out/client/Button/init.lua", makeRojoTree())).toBe(
				"ReplicatedStorage/client/Button",
			);
		});

		it("should normalize backslashes", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsPathToDataModel("out\\client\\Button.luau", makeRojoTree())).toBe(
				"ReplicatedStorage/client/Button",
			);
		});

		it("should return undefined when no mapping found", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsPathToDataModel("unknown/file.luau", makeRojoTree())).toBeUndefined();
		});

		it("should handle paths without Luau extension", ({ expect }) => {
			expect.assertions(1);

			expect(mapFsPathToDataModel("out/client/Button", makeRojoTree())).toBe(
				"ReplicatedStorage/client/Button",
			);
		});

		it("should handle deeply nested paths", ({ expect }) => {
			expect.assertions(1);

			expect(
				mapFsPathToDataModel("out/client/components/ui/Button.luau", makeRojoTree()),
			).toBe("ReplicatedStorage/client/components/ui/Button");
		});

		it("should map root init.luau when tree root has $path", ({ expect }) => {
			expect.assertions(1);

			const rootOnlyTree = { $path: "out" } satisfies RojoTreeNode;

			expect(mapFsPathToDataModel("out/init.luau", rootOnlyTree)).toBe("");
		});

		it("should map nested file when tree root has $path", ({ expect }) => {
			expect.assertions(1);

			const rootOnlyTree = { $path: "out" } satisfies RojoTreeNode;

			expect(mapFsPathToDataModel("out/core/module.luau", rootOnlyTree)).toBe("core/module");
		});

		it("should map nested init.luau when tree root has $path", ({ expect }) => {
			expect.assertions(1);

			const rootOnlyTree = { $path: "out" } satisfies RojoTreeNode;

			expect(mapFsPathToDataModel("out/core/init.luau", rootOnlyTree)).toBe("core");
		});

		it("should return undefined when tree root $path does not match", ({ expect }) => {
			expect.assertions(1);

			const rootOnlyTree = { $path: "out" } satisfies RojoTreeNode;

			expect(mapFsPathToDataModel("other/file.luau", rootOnlyTree)).toBeUndefined();
		});

		it("should fall through to findInTree when root $path is an optional object", ({
			expect,
		}) => {
			expect.assertions(1);

			const tree = {
				$path: { optional: "out" },
				ReplicatedStorage: { lib: { $path: "lib" } },
			} satisfies RojoTreeNode;

			expect(mapFsPathToDataModel("lib/foo.luau", tree)).toBe("ReplicatedStorage/lib/foo");
		});
	});
});
