import { describe, it } from "vitest";

import { findInTree, matchNodePath } from "./tree-mapper.ts";
import type { RojoTreeNode } from "./tree-node.ts";

const simpleRojoTree = {
	$className: "DataModel",
	ReplicatedStorage: {
		client: { $path: "out/client" },
	},
	ServerScriptService: {
		server: { $path: "out/server" },
	},
} satisfies RojoTreeNode;

describe("tree-mapper", () => {
	describe(matchNodePath, () => {
		it("should match an optional $path exactly", ({ expect }) => {
			expect.assertions(1);

			const node = { $path: { optional: "out/client" } } satisfies RojoTreeNode;

			expect(
				matchNodePath({
					childDataModelPath: "ReplicatedStorage/client",
					childNode: node,
					targetPath: "out/client",
				}),
			).toBe("ReplicatedStorage/client");
		});

		it("should match a target under an optional $path", ({ expect }) => {
			expect.assertions(1);

			const node = { $path: { optional: "out/client" } } satisfies RojoTreeNode;

			expect(
				matchNodePath({
					childDataModelPath: "ReplicatedStorage/client",
					childNode: node,
					targetPath: "out/client/ui",
				}),
			).toBe("ReplicatedStorage/client/ui");
		});

		it("should return DataModel path on exact match", ({ expect }) => {
			expect.assertions(1);

			const node = { $path: "out/client" } satisfies RojoTreeNode;

			expect(
				matchNodePath({
					childDataModelPath: "ReplicatedStorage/client",
					childNode: node,
					targetPath: "out/client",
				}),
			).toBe("ReplicatedStorage/client");
		});

		it("should strip trailing slash before matching", ({ expect }) => {
			expect.assertions(1);

			const node = { $path: "out/client/" } satisfies RojoTreeNode;

			expect(
				matchNodePath({
					childDataModelPath: "ReplicatedStorage/client",
					childNode: node,
					targetPath: "out/client",
				}),
			).toBe("ReplicatedStorage/client");
		});

		it("should return nested DataModel path when target is under $path", ({ expect }) => {
			expect.assertions(1);

			const node = { $path: "out/client" } satisfies RojoTreeNode;

			expect(
				matchNodePath({
					childDataModelPath: "ReplicatedStorage/client",
					childNode: node,
					targetPath: "out/client/ui",
				}),
			).toBe("ReplicatedStorage/client/ui");
		});

		it("should return undefined when paths do not match", ({ expect }) => {
			expect.assertions(1);

			const node = { $path: "out/server" } satisfies RojoTreeNode;

			expect(
				matchNodePath({
					childDataModelPath: "ServerScriptService/server",
					childNode: node,
					targetPath: "out/client",
				}),
			).toBeUndefined();
		});

		it("should not match partial directory names", ({ expect }) => {
			expect.assertions(1);

			const node = { $path: "out/cli" } satisfies RojoTreeNode;

			expect(
				matchNodePath({
					childDataModelPath: "ReplicatedStorage/cli",
					childNode: node,
					targetPath: "out/client",
				}),
			).toBeUndefined();
		});

		it("should return undefined when node has no $path", ({ expect }) => {
			expect.assertions(1);

			const node = { $className: "Folder" } satisfies RojoTreeNode;

			expect(
				matchNodePath({
					childDataModelPath: "ReplicatedStorage/folder",
					childNode: node,
					targetPath: "out/client",
				}),
			).toBeUndefined();
		});
	});

	describe(findInTree, () => {
		it("should skip object metadata but search child names ending in a dollar", ({
			expect,
		}) => {
			expect.assertions(2);

			const tree = {
				$properties: { Hidden: { $path: "source" } },
				Child$: { $path: "source" },
			};

			expect(findInTree({ currentDataModelPath: "", node: tree, targetPath: "source" })).toBe(
				"Child$",
			);
			expect(
				findInTree({
					currentDataModelPath: "",
					node: { $properties: { Hidden: { $path: "source" } } },
					targetPath: "source",
				}),
			).toBeUndefined();
		});

		it("should find an optional $path entry", ({ expect }) => {
			expect.assertions(1);

			const tree = {
				ReplicatedStorage: { tests: { $path: { optional: "src/tests" } } },
			} satisfies RojoTreeNode;

			expect(
				findInTree({ currentDataModelPath: "", node: tree, targetPath: "src/tests" }),
			).toBe("ReplicatedStorage/tests");
		});

		it("should find exact $path match", ({ expect }) => {
			expect.assertions(1);

			expect(
				findInTree({
					currentDataModelPath: "",
					node: simpleRojoTree,
					targetPath: "out/client",
				}),
			).toBe("ReplicatedStorage/client");
		});

		it("should find nested path under $path entry", ({ expect }) => {
			expect.assertions(1);

			expect(
				findInTree({
					currentDataModelPath: "",
					node: simpleRojoTree,
					targetPath: "out/client/ui",
				}),
			).toBe("ReplicatedStorage/client/ui");
		});

		it("should find deeply nested tree structures", ({ expect }) => {
			expect.assertions(1);

			const nestedTree = {
				$className: "DataModel",
				ReplicatedStorage: {
					shared: {
						lib: { $path: "out/shared/lib" },
					},
				},
			} satisfies RojoTreeNode;

			expect(
				findInTree({
					currentDataModelPath: "",
					node: nestedTree,
					targetPath: "out/shared/lib",
				}),
			).toBe("ReplicatedStorage/shared/lib");
		});

		it("should return undefined when no match", ({ expect }) => {
			expect.assertions(1);

			expect(
				findInTree({
					currentDataModelPath: "",
					node: simpleRojoTree,
					targetPath: "out/unknown",
				}),
			).toBeUndefined();
		});

		it("should skip $ prefixed keys", ({ expect }) => {
			expect.assertions(1);

			const tree = {
				$className: "DataModel",
				$properties: { Name: "Game" },
			} satisfies RojoTreeNode;

			expect(
				findInTree({ currentDataModelPath: "", node: tree, targetPath: "out/client" }),
			).toBeUndefined();
		});

		it("should skip non-object values", ({ expect }) => {
			expect.assertions(1);

			const tree = {
				$className: "DataModel",
				$ignoreUnknownInstances: true,
			} satisfies RojoTreeNode;

			expect(
				findInTree({ currentDataModelPath: "", node: tree, targetPath: "out/client" }),
			).toBeUndefined();
		});

		it("should build DataModel path from current path", ({ expect }) => {
			expect.assertions(1);

			const subtree = {
				lib: { $path: "out/shared/lib" },
			} satisfies RojoTreeNode;

			expect(
				findInTree({
					currentDataModelPath: "ReplicatedStorage/shared",
					node: subtree,
					targetPath: "out/shared/lib",
				}),
			).toBe("ReplicatedStorage/shared/lib");
		});
	});
});
