import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import path from "node:path";
import { describe, it } from "vitest";

import {
	collectPaths,
	loadRojoProject,
	mapFsPathToDataModel,
	RbxPathParent,
	RojoResolver,
} from "#src/index.ts";

function makeProject() {
	const root = path.resolve("virtual-rojo-project");
	const { fileSystem } = createMemoryFileSystem(
		{
			"default.project.json": JSON.stringify({
				name: "Game",
				tree: {
					$className: "DataModel",
					ReplicatedStorage: { Nested: { $path: "nested" } },
				},
			}),
			"nested/default.project.json": JSON.stringify({
				name: "Nested",
				tree: { $path: "source" },
			}),
			"nested/source/module.luau": "return {}\n",
		},
		root,
	);
	return { fileSystem, root };
}

describe("rojo project API", () => {
	it("should map modules in synthetic source roots", ({ expect }) => {
		expect.assertions(4);

		const root = path.resolve("virtual-rojo-synthetic");
		const { fileSystem } = createMemoryFileSystem(
			{
				"first/module.luau": "return {}\n",
				"second/module.luau": "return {}\n",
			},
			root,
		);
		const resolvers = ["first", "second"].map((directory) => {
			return RojoResolver.synthetic(path.join(root, directory), fileSystem);
		});

		expect(resolvers[0]!.walkedDirectories).toContain(path.join(root, "first"));
		expect(resolvers[1]!.walkedDirectories).toContain(path.join(root, "second"));
		expect(
			resolvers[0]!.getRbxPathFromFilePath(path.join(root, "first/module.luau")),
		).toStrictEqual(["module"]);
		expect(
			resolvers[1]!.getRbxPathFromFilePath(path.join(root, "second/module.luau")),
		).toStrictEqual(["module"]);
	});

	it("should use the exported parent marker for each ascending step", ({ expect }) => {
		expect.assertions(3);

		expect(RojoResolver.relative(["A", "B"], [])).toStrictEqual([RbxPathParent, RbxPathParent]);
		expect(RojoResolver.relative(["A", "B"], ["A", "C"])).toStrictEqual([RbxPathParent, "C"]);
		expect(RojoResolver.relative([], ["A"])).toStrictEqual(["A"]);
	});

	it("should agree on loaded mounts, path mapping and resolver snapshots", ({ expect }) => {
		expect.assertions(4);

		const { fileSystem, root } = makeProject();
		const projectPath = path.join(root, "default.project.json");
		const loaded = loadRojoProject(projectPath, fileSystem);
		const mounts: Array<string> = [];
		collectPaths(loaded.tree, mounts);
		const resolver = RojoResolver.fromPath(projectPath, fileSystem);

		expect(mounts).toStrictEqual(["nested/source"]);
		expect(mapFsPathToDataModel("nested/source/module.luau", loaded.tree)).toBe(
			"ReplicatedStorage/Nested/module",
		);
		expect(
			resolver.getRbxPathFromFilePath(path.join(root, "nested/source/module.luau")),
		).toStrictEqual(["ReplicatedStorage", "Nested", "module"]);
		expect(RojoResolver.fromState(resolver.getState()).getState()).toStrictEqual(
			resolver.getState(),
		);
	});

	it("should follow a directory link", ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, root } = makeProject();
		fileSystem.symlinkSync(path.join(root, "nested/source"), path.join(root, "linked"));
		const resolver = RojoResolver.fromTree(
			{ basePath: root, tree: { $path: "linked" } },
			fileSystem,
		);

		expect(resolver.walkedDirectories).toContain(path.join(root, "nested/source"));
		expect(
			resolver.getRbxPathFromFilePath(path.join(root, "linked/module.luau")),
		).toStrictEqual(["module"]);
	});
});
