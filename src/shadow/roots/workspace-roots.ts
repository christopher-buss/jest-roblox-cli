import { loadRojoProject, resolveNestedProjects } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";
import process from "node:process";

import { ConfigError } from "../../config/errors.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { CopyIgnoreMatcher } from "../../instrument/discover-files.ts";
import type { InstrumentUniverse } from "../../instrument/instrument-universe.ts";
import { nodeTsconfigReader, type TsconfigReader } from "../../tsconfig/tsconfig-mappings.ts";
import { discoverLuauRoots, isLuauFile } from "./discover-roots.ts";
import type { NarrowedMount } from "./narrow-roots.ts";
import { narrowRootsInFrame } from "./narrow-roots.ts";
import { collectRojoMounts } from "./root-reachability.ts";

/** One workspace package, as root discovery and synthesis read it. */
export interface WorkspacePackageDescriptor {
	/** Package name. */
	name: string;
	/** Per-package `luauRoots`; empty or undefined walks the rojo tree. */
	luauRoots?: Array<string> | undefined;
	/** Directory the package's roots are relative to. */
	packageDirectory: string;
	/** The package's rojo project file. */
	rojoProjectPath: string;
}

interface PackageIgnore {
	copyMatcher: CopyIgnoreMatcher;
	matcher: (filePath: string) => boolean;
}

interface NarrowPackageOptions {
	descriptor: WorkspacePackageDescriptor;
	fileSystem: FileSystem;
	ignore: PackageIgnore;
	tsconfigReader?: TsconfigReader;
	universe: InstrumentUniverse | undefined;
}

export function narrowPackageRoots({
	descriptor,
	fileSystem,
	ignore,
	tsconfigReader = nodeTsconfigReader,
	universe,
}: NarrowPackageOptions): Array<NarrowedMount> {
	const tree = resolvePackageTree(descriptor, fileSystem);
	const rojoDirectory = path.dirname(descriptor.rojoProjectPath);
	const resolvedRoots = resolvePackageRoots({
		descriptor,
		fileSystem,
		ignore,
		tree,
		tsconfigReader,
	});
	return narrowRootsInFrame(resolvedRoots, {
		fileSystem,
		frame: descriptor.packageDirectory,
		isCopyIgnored: ignore.copyMatcher,
		rojoMounts: collectRojoMounts(tree, rojoDirectory),
		universe,
	});
}

function resolvePackageTree(
	descriptor: WorkspacePackageDescriptor,
	fileSystem: FileSystem,
): RojoTreeNode {
	const project = loadRojoProject(descriptor.rojoProjectPath, fileSystem);
	return resolveNestedProjects(
		{ rootDirectory: path.dirname(descriptor.rojoProjectPath), tree: project.tree },
		fileSystem,
	);
}

function readTsconfigRoots(
	packageDirectory: string,
	tsconfigReader: TsconfigReader,
): Array<string> | undefined {
	const outDirectory = tsconfigReader(packageDirectory)?.config.compilerOptions?.outDir;
	return outDirectory === undefined ? undefined : [outDirectory];
}

function resolvePackageRoots({
	descriptor,
	fileSystem,
	ignore,
	tree,
	tsconfigReader,
}: {
	descriptor: WorkspacePackageDescriptor;
	fileSystem: FileSystem;
	ignore: PackageIgnore;
	tree: RojoTreeNode;
	tsconfigReader: TsconfigReader;
}): Array<string> {
	const roots = discoverLuauRoots({
		check: {
			frameName: "the package",
			subject: descriptor.name,
			warn: (text) => {
				process.stderr.write(text);
			},
		},
		explicit: descriptor.luauRoots,
		fileSystem,
		frame: descriptor.packageDirectory,
		holdsRoot: isLuauFile,
		isIgnored: ignore.matcher,
		rojo: { rojoDirectory: path.dirname(descriptor.rojoProjectPath), tree },
	});
	const resolvedRoots = roots ?? readTsconfigRoots(descriptor.packageDirectory, tsconfigReader);
	if (resolvedRoots === undefined || resolvedRoots.length === 0) {
		throw new ConfigError(
			`Could not determine luauRoots for package "${descriptor.name}". Set luauRoots or ensure tsconfig has outDir.`,
		);
	}

	return resolvedRoots;
}
