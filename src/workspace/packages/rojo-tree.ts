import { loadRojoProject, rebaseTreePaths } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";

export function loadPackageRojoTree({
	fileSystem,
	packageDirectory,
	rojoProjectPath,
}: {
	readonly fileSystem: FileSystem;
	readonly packageDirectory: string;
	readonly rojoProjectPath: string;
}): RojoTreeNode {
	const rojoDirectory = path.dirname(rojoProjectPath);
	const project = loadRojoProject(rojoProjectPath, fileSystem);
	return rebaseTreePaths({
		fromDirectory: rojoDirectory,
		node: project.tree,
		toDirectory: packageDirectory,
	});
}
