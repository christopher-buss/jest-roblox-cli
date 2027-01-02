import assert from "node:assert/strict";
import path from "node:path";

import { loadRojoProject, parseRojoProject } from "#src/loader.ts";
import { RojoResolver } from "#src/rojo/resolver.ts";
import { walkRojoConfig } from "#src/rojo/walker.ts";
import { makeFileSystem } from "#test/helpers/unit/file-system";

const NESTED_PROJECT = { name: "Nested", tree: { $className: "Folder", $path: "lib" } };
const PROJECT = {
	name: "Warm",
	tree: {
		$className: "DataModel",
		ReplicatedStorage: {
			$properties: { Archivable: true },
			Lib: { $path: "nested.project.json" },
			Optional: { $path: { optional: "missing" } },
			Shared: { $path: "src" },
		},
	},
};

function warmRuntime(): void {
	const directory = path.resolve("virtual-rojo");
	const { fileSystem } = makeFileSystem({
		[path.join(directory, "default.project.json")]: JSON.stringify(PROJECT),
		[path.join(directory, "lib/init.luau")]: "return 1",
		[path.join(directory, "nested.project.json")]: JSON.stringify(NESTED_PROJECT),
		[path.join(directory, "src/main.luau")]: "return 1",
	});
	const projectFile = path.join(directory, "default.project.json");
	// ArkType interprets a schema on its first call and compiles it on the
	// second.
	for (let pass = 0; pass < 2; pass++) {
		loadRojoProject(projectFile, fileSystem);
		walkRojoConfig(projectFile, fileSystem);
		RojoResolver.fromPath(projectFile, fileSystem);
	}

	for (const invalid of [{ tree: {} }, { name: "Warm", servePort: "x", tree: [] }]) {
		assert.throws(() => parseRojoProject(JSON.stringify(invalid), projectFile));
	}
}

warmRuntime();
