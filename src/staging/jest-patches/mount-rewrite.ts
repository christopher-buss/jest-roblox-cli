import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import { normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";
import { childNodes, isDirectory, isWithin, mountOf } from "./package-scan.ts";
import { contentKey, fileStamps, writeOnce } from "./shadow-copy.ts";

export interface MountRewrite {
	fileSystem: FileSystem;
	packageCopies: ReadonlyMap<string, string>;
	projectDirectory: string;
	shadowDirectory: string;
}

const SPINE_DIRECTORY = ".spine";

export function rewriteMounts(node: RojoTreeNode, rewrite: MountRewrite): void {
	const children = childNodes(node);
	const mount = mountOf(node);
	if (mount !== undefined) {
		rewriteMount(node, { mount: path.resolve(rewrite.projectDirectory, mount), rewrite });
	}

	for (const [, child] of children) {
		rewriteMounts(child, rewrite);
	}
}

function writeLooseFiles(rewrite: MountRewrite, directory: string): string {
	const { fileSystem } = rewrite;
	const stamps = fileStamps(fileSystem, { directory, isRecursive: false });
	const copy = path.join(
		rewrite.shadowDirectory,
		SPINE_DIRECTORY,
		contentKey([directory, ...stamps]),
	);
	writeOnce(fileSystem, {
		fill: (staging) => {
			fileSystem.mkdirSync(staging, { recursive: true });
			const entries = fileSystem.readdirSync(directory, { withFileTypes: true });
			for (const entry of entries) {
				const from = path.join(directory, entry.name);
				if (!isDirectory(fileSystem, from)) {
					fileSystem.copyFileSync(from, path.join(staging, entry.name));
				}
			}
		},
		target: copy,
	});
	return copy;
}

function demote(
	node: RojoTreeNode,
	{
		directory,
		rewrite,
		targets,
	}: { directory: string; rewrite: MountRewrite; targets: ReadonlyArray<string> },
): void {
	node.$path = normalizeWindowsPath(writeLooseFiles(rewrite, directory));
	const entries = rewrite.fileSystem.readdirSync(directory, { withFileTypes: true });
	for (const entry of entries) {
		const child = path.join(directory, entry.name);
		if (node[entry.name] !== undefined || !isDirectory(rewrite.fileSystem, child)) {
			continue;
		}

		const copy = rewrite.packageCopies.get(child);
		if (copy !== undefined) {
			node[entry.name] = { $path: normalizeWindowsPath(copy) };
		} else if (targets.some((target) => isWithin(target, child))) {
			const demoted: RojoTreeNode = {};
			demote(demoted, { directory: child, rewrite, targets });
			node[entry.name] = demoted;
		} else {
			node[entry.name] = { $path: normalizeWindowsPath(child) };
		}
	}
}

function rewriteMount(
	node: RojoTreeNode,
	{ mount, rewrite }: { mount: string; rewrite: MountRewrite },
): void {
	for (const [root, copy] of rewrite.packageCopies) {
		if (isWithin(mount, root)) {
			node.$path = normalizeWindowsPath(path.join(copy, path.relative(root, mount)));
			return;
		}
	}

	const targets = rewrite.packageCopies
		.keys()
		.filter((root) => isWithin(root, mount))
		.toArray();
	if (targets.length > 0 && isDirectory(rewrite.fileSystem, mount)) {
		demote(node, { directory: mount, rewrite, targets });
	}
}
