import { findRojoProjectFile, type RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";

import { atomicWrite } from "../../file-system/atomic-write.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ResolvedConfig } from "../resolved/resolved-config.ts";

const LAYOUT_PROJECT_FILE = ".jest-roblox-layout.project.json";

const JEST_PACKAGES_PROJECT = path.join("node_modules", "@rbxts-js.project.json");
const SKIPPED_DIRECTORIES = new Set(["node_modules"]);

export interface RojoProjectOptions {
	config: Pick<ResolvedConfig, "rojoProject" | "rootDir">;
	defaultFile?: string | undefined;
	fileSystem: FileSystem;
}

export function resolveRojoProject({
	config,
	defaultFile,
	fileSystem,
}: RojoProjectOptions): string | undefined {
	const configured = config.rojoProject ?? defaultFile;
	if (configured !== undefined) {
		return path.resolve(config.rootDir, configured);
	}

	if (!fileSystem.existsSync(config.rootDir)) {
		return undefined;
	}

	return (
		writeLayoutProject(config.rootDir, fileSystem) ??
		findRojoProjectFile(config.rootDir, fileSystem)
	);
}

export function withRojoProject<T extends Pick<ResolvedConfig, "rojoProject" | "rootDir">>(
	config: T,
	fileSystem: FileSystem,
): T {
	return { ...config, rojoProject: resolveRojoProject({ config, fileSystem }) };
}

/**
 * Settle a loaded config's Rojo project the way a run does.
 *
 * @param options - Config and file system.
 * @returns The config with `rojoProject` absolute, or unset when there is none.
 */
export function resolveLayoutProject({
	config,
	fileSystem,
}: {
	/** Config to resolve the Rojo project of. */
	config: ResolvedConfig;
	/** File system the project file and layout are read from. */
	fileSystem: FileSystem;
}): ResolvedConfig {
	return withRojoProject(config, fileSystem);
}

export function requireRojoProject(config: Pick<ResolvedConfig, "rojoProject">): string {
	if (config.rojoProject !== undefined) {
		return config.rojoProject;
	}

	throw new Error(
		"No Rojo project found. Set rojoProject in config or add a .project.json file.",
	);
}

function mountDirectories(rootDirectory: string, fileSystem: FileSystem): RojoTreeNode {
	const entries = fileSystem.readdirSync(rootDirectory, { withFileTypes: true });
	const mounts = entries
		.filter((entry) => entry.isDirectory())
		.filter((entry) => !entry.name.startsWith(".") && !SKIPPED_DIRECTORIES.has(entry.name))
		.map((entry) => [entry.name, { $path: entry.name }] as const);

	return Object.fromEntries(mounts);
}

function findJestPackagesProject(
	rootDirectory: string,
	fileSystem: FileSystem,
): string | undefined {
	for (let directory = rootDirectory; ; directory = path.dirname(directory)) {
		const candidate = path.join(directory, JEST_PACKAGES_PROJECT);
		if (fileSystem.existsSync(candidate)) {
			return path.relative(rootDirectory, candidate).split(path.sep).join("/");
		}

		if (path.dirname(directory) === directory) {
			return undefined;
		}
	}
}

function buildLayoutProject(
	rootDirectory: string,
	fileSystem: FileSystem,
): { name: string; tree: RojoTreeNode } {
	const name = path.basename(rootDirectory);
	const replicatedStorage: RojoTreeNode = {
		[name]: { $className: "Folder", ...mountDirectories(rootDirectory, fileSystem) },
		$className: "ReplicatedStorage",
	};

	const jestPackages = findJestPackagesProject(rootDirectory, fileSystem);
	if (jestPackages !== undefined) {
		replicatedStorage["node_modules"] = {
			"$className": "Folder",
			"@rbxts-js": { $className: "Folder", $path: jestPackages },
		};
	}

	return {
		name,
		tree: {
			$className: "DataModel",
			ReplicatedStorage: replicatedStorage,
			ServerScriptService: {
				$className: "ServerScriptService",
				$properties: { LoadStringEnabled: true },
			},
			Workspace: {
				$className: "Workspace",
				$properties: { SignalBehavior: "Deferred" },
			},
		},
	};
}

function readLayoutContents(projectPath: string, fileSystem: FileSystem): string | undefined {
	try {
		return fileSystem.readFileSync(projectPath, "utf-8");
	} catch {
		return undefined;
	}
}

function writeLayoutProject(rootDirectory: string, fileSystem: FileSystem): string | undefined {
	const files = fileSystem.readdirSync(rootDirectory, "utf-8");
	const isLuauOnly =
		!files.includes("tsconfig.json") &&
		files.every((file) => !file.endsWith(".project.json") || file === LAYOUT_PROJECT_FILE);
	if (!isLuauOnly) {
		return undefined;
	}

	const projectPath = path.join(rootDirectory, LAYOUT_PROJECT_FILE);
	const contents = JSON.stringify(buildLayoutProject(rootDirectory, fileSystem));
	if (readLayoutContents(projectPath, fileSystem) !== contents) {
		atomicWrite({ contents, fileSystem, targetPath: projectPath });
	}

	return projectPath;
}
