import * as path from "node:path";

import type { FileSystem } from "../file-system/file-system.ts";
import { matchesGlobPattern } from "../paths/glob.ts";
import { isWithinRoot, normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import { findWorkspaceRoot } from "../workspace/enumeration/workspace-root.ts";

export interface ChangeScope {
	forceRerunTriggers: ReadonlyArray<string>;
	projectRoot: string;
	rojoRoots: ReadonlyArray<string>;
	workspaceRoot: string;
}

export type ChangeKind = "ignored" | "module" | "opaque" | "trigger";

export interface ChangeScopeInput {
	fileSystem: FileSystem;
	forceRerunTriggers: ReadonlyArray<string>;
	projectRoot: string;
	rojoRoots: Iterable<string>;
}

const LUAU_FILE = /\.luau?$/;
const LUAU_SCRIPT = /\.(?:client|server)\.luau?$/;

export function resolveChangeScope({
	fileSystem,
	forceRerunTriggers,
	projectRoot,
	rojoRoots,
}: ChangeScopeInput): ChangeScope {
	const root = path.resolve(projectRoot);
	return {
		forceRerunTriggers,
		projectRoot: normalizeWindowsPath(root),
		rojoRoots: Array.from(rojoRoots, (mount) => normalizeWindowsPath(path.resolve(mount))),
		workspaceRoot: normalizeWindowsPath(findWorkspaceRoot(root, fileSystem) ?? root),
	};
}

export function classifyChange(scope: ChangeScope, file: string): ChangeKind {
	const fromWorkspace = path.posix.relative(scope.workspaceRoot, file);
	const isTrigger =
		isWithinRoot(file, scope.workspaceRoot) &&
		scope.forceRerunTriggers.some((pattern) => matchesGlobPattern(fromWorkspace, pattern));
	if (isTrigger) {
		return "trigger";
	}

	if (scope.rojoRoots.some((root) => isWithinRoot(file, root))) {
		return LUAU_FILE.test(file) && !LUAU_SCRIPT.test(file) ? "module" : "opaque";
	}

	return isWithinRoot(file, scope.projectRoot) ? "opaque" : "ignored";
}
