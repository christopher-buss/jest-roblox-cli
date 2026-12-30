import { isRojoTreeNode, resolveNestedProjectSources, unwrapPath } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import { type } from "arktype";
import * as path from "node:path";

import { ConfigError } from "../../config/errors.ts";
import type { FileSystem } from "../../file-system/file-system.ts";

export interface PackageScanOptions {
	fileSystem: FileSystem;
	projectDirectory: string;
	targets: ReadonlyArray<PackageTarget>;
	tree: RojoTreeNode;
}

export interface PackageScan {
	nestedIgnores: Array<string>;
	roots: Map<string, Set<string>>;
	tree: RojoTreeNode;
}

interface PackageTarget {
	name: string;
	files: ReadonlyArray<string>;
}

const ignoresSchema = type({ "globIgnorePaths?": "string[]" });

interface Scan {
	fileSystem: FileSystem;
	nestedIgnores: Array<string>;
	projectDirectory: string;
	roots: Map<string, Set<string>>;
	targets: ReadonlyArray<PackageTarget>;
	visited: Set<string>;
}

export function mountOf(node: RojoTreeNode): string | undefined {
	return unwrapPath(node.$path);
}

export function childNodes(node: RojoTreeNode): Array<[string, RojoTreeNode]> {
	return Object.entries(node).filter((entry): entry is [string, RojoTreeNode] => {
		return !entry[0].startsWith("$") && isRojoTreeNode(entry[1]);
	});
}

export function isWithin(child: string, parent: string): boolean {
	const relative = path.relative(parent, child);
	return !relative.startsWith("..") && !path.isAbsolute(relative);
}

export function isDirectory(fileSystem: FileSystem, directory: string): boolean {
	return fileSystem.statSync(directory, { throwIfNoEntry: false })?.isDirectory() === true;
}

export function packageFolderNames(name: string): [kebab: string, pascal: string] {
	const pascal = name
		.split("-")
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join("");
	return [name, pascal];
}

export function readIgnores(project: JSONValue, source: string): Array<string> {
	const parsed = ignoresSchema(project);
	if (parsed instanceof type.errors) {
		throw new ConfigError(
			`jestPatches: ${source} has invalid globIgnorePaths: ${parsed.summary}`,
		);
	}

	return parsed.globIgnorePaths ?? [];
}

export function scanPackages({
	fileSystem,
	projectDirectory,
	targets,
	tree,
}: PackageScanOptions): PackageScan {
	const scan: Scan = {
		fileSystem,
		nestedIgnores: [],
		projectDirectory,
		roots: new Map(),
		targets,
		visited: new Set(),
	};
	return { nestedIgnores: scan.nestedIgnores, roots: scan.roots, tree: inlineTree(tree, scan) };
}

function recordPackage(scan: Scan, directory: string): boolean {
	const name = path.basename(directory);
	let isRoot = false;
	for (const target of scan.targets) {
		if (!packageFolderNames(target.name).includes(name)) {
			continue;
		}

		const missing = target.files.filter((file) => {
			return !scan.fileSystem.existsSync(path.join(directory, file));
		});
		if (missing.length === target.files.length) {
			continue;
		}

		if (missing.length > 0) {
			throw new ConfigError(
				`jestPatches: ${directory} holds ${target.name} but lacks ${missing.join(", ")}.`,
				"Install the Jest release the Jest Patches target, or turn jestPatches off.",
			);
		}

		scan.roots.getOrInsert(target.name, new Set()).add(directory);
		isRoot = true;
	}

	return isRoot;
}

function scanDescendants(
	scan: Scan,
	{ chain, directory }: { chain: ReadonlySet<string>; directory: string },
): void {
	const real = scan.fileSystem.realpathSync(directory);
	if (chain.has(real) || scan.visited.has(directory)) {
		return;
	}

	scan.visited.add(directory);
	if (recordPackage(scan, directory)) {
		return;
	}

	const inner = new Set([...chain, real]);
	const entries = scan.fileSystem.readdirSync(directory, { withFileTypes: true });
	for (const entry of entries) {
		const child = path.join(directory, entry.name);
		if (isDirectory(scan.fileSystem, child)) {
			scanDescendants(scan, { chain: inner, directory: child });
		}
	}
}

function scanMount(scan: Scan, mount: string): void {
	if (!isDirectory(scan.fileSystem, mount)) {
		return;
	}

	for (let ancestor = path.dirname(mount); ; ancestor = path.dirname(ancestor)) {
		recordPackage(scan, ancestor);
		if (path.dirname(ancestor) === ancestor) {
			break;
		}
	}

	scanDescendants(scan, { chain: new Set(), directory: mount });
}

function collectMounts(scan: Scan, node: RojoTreeNode): Array<string> {
	const mount = mountOf(node);
	const nested = childNodes(node).flatMap(([, child]) => collectMounts(scan, child));
	return mount === undefined ? nested : [path.resolve(scan.projectDirectory, mount), ...nested];
}

function hasMountedCopy(scan: Scan, node: RojoTreeNode): boolean {
	const mounts = collectMounts(scan, node);
	for (const mount of mounts) {
		scanMount(scan, mount);
	}

	const roots = [...scan.roots.values()].flatMap((found) => [...found]);
	return mounts.some((mount) => {
		return roots.some((root) => isWithin(root, mount) || isWithin(mount, root));
	});
}

function inlineTree(node: RojoTreeNode, scan: Scan): RojoTreeNode {
	if (mountOf(node) === undefined) {
		const copy: RojoTreeNode = { ...node };
		for (const [key, child] of childNodes(node)) {
			copy[key] = inlineTree(child, scan);
		}

		return copy;
	}

	const resolved = resolveNestedProjectSources(
		{ rootDirectory: scan.projectDirectory, tree: node },
		scan.fileSystem,
	);
	if (!hasMountedCopy(scan, resolved.tree)) {
		return node;
	}

	for (const projectFile of resolved.projectFiles) {
		const nested = JSON.parse(scan.fileSystem.readFileSync(projectFile, "utf-8"));
		scan.nestedIgnores.push(...readIgnores(nested, projectFile));
	}

	return resolved.tree;
}
