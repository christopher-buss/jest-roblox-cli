import { collectPaths, resolveMountPath } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";
import process from "node:process";

import type { FileSystem } from "../../file-system/file-system.ts";
import {
	isWithinRoot,
	normalizeWindowsPath,
	relativeToRoot,
	toPosixRoot,
} from "../../paths/normalize-windows-path.ts";

export interface RootReachability {
	base: string;
	mounts: Set<string>;
	rawRoot: string;
	subject?: string | undefined;
}

export interface MountFrame {
	frame: string;
	rojoDirectory: string;
}

export function containsMatchingFile(
	fileSystem: FileSystem,
	{ directoryPath, matches }: { directoryPath: string; matches: (name: string) => boolean },
): boolean {
	const entries = fileSystem.readdirSync(directoryPath, { withFileTypes: true });
	return entries.some((entry) => {
		if (entry.isFile() && matches(entry.name)) {
			return true;
		}

		if (entry.isDirectory()) {
			return containsMatchingFile(fileSystem, {
				directoryPath: path.join(directoryPath, entry.name),
				matches,
			});
		}

		return false;
	});
}

export function collectRojoMounts(tree: RojoTreeNode, rojoDirectory: string): Set<string> {
	const collected: Array<string> = [];
	collectPaths(tree, collected);

	// Roots compared against these also pass through `normalizeWindowsPath`.
	return new Set(
		collected.map((rawPath) => {
			return normalizeWindowsPath(resolveMountPath(inCwdFrame(rojoDirectory), rawPath));
		}),
	);
}

export function unreachableRootWarning({
	base,
	mounts,
	rawRoot,
	subject,
}: RootReachability): string | undefined {
	// Must resolve exactly as `collectRojoMounts` resolves the mounts.
	const root = normalizeWindowsPath(resolveMountPath(inCwdFrame(base), rawRoot));
	const isReached = [...mounts].some((mount) => {
		return isWithinRoot(mount, root) || isWithinRoot(root, mount);
	});
	if (isReached) {
		return undefined;
	}

	const owner = subject === undefined ? "" : ` in ${subject}`;
	return `Warning: luauRoot "${rawRoot}"${owner} does not correspond to any rojo $path mount, so it reports no coverage.\n`;
}

export function resolveMountWithin(
	rawPath: string,
	{ frame, rojoDirectory }: MountFrame,
): string | undefined {
	const base = toPosixRoot(inCwdFrame(frame));
	// Must resolve exactly as `collectRojoMounts` resolves the same `$path`.
	const absolute = toPosixRoot(resolveMountPath(inCwdFrame(rojoDirectory), rawPath));
	// Not `path.relative`: it resolves a file-system-root frame against cwd.
	return absolute === base ? undefined : relativeToRoot(base, absolute);
}

function inCwdFrame(directory: string): string {
	return resolveMountPath(normalizeWindowsPath(process.cwd()), directory);
}
