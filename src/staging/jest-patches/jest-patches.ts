import { isRojoTreeNode } from "@isentinel/rojo-utils";
import type { RojoTreeNode } from "@isentinel/rojo-utils";

import { createHash } from "node:crypto";
import * as path from "node:path";
import type { Except } from "type-fest";

import { ConfigError } from "../../config/errors.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { isJsonObject } from "../paths/relativize-paths.ts";
import { rewriteMounts } from "./mount-rewrite.ts";
import { isDirectory, packageFolderNames, readIgnores, scanPackages } from "./package-scan.ts";
import { contentKey, fileStamps, writeOnce } from "./shadow-copy.ts";
import type { FileDiff } from "./unified-diff.ts";
import { applyFileDiff, parseGitDiff } from "./unified-diff.ts";

export interface JestPatchFile {
	path: string;
	text: string;
}

export interface ApplyJestPatchesOptions {
	fileSystem: FileSystem;
	patches: ReadonlyArray<JestPatchFile>;
	projectDirectory: string;
	projectJson: string;
	shadowDirectory: string;
}

interface JestPatch {
	name: string;
	diffs: Array<FileDiff>;
	source: string;
	text: string;
}

interface PatchedCopy {
	fileSystem: FileSystem;
	patch: JestPatch;
	root: string;
	shadowDirectory: string;
}

export function hashJestPatches(patches: ReadonlyArray<JestPatchFile>): string {
	const digest = createHash("sha256");
	for (const patch of patches) {
		digest.update(`${patch.path}\0${patch.text}\0`);
	}

	return digest.digest("hex");
}

export function applyJestPatches(options: ApplyJestPatchesOptions): string {
	const { fileSystem, projectJson } = options;
	const projectDirectory = path.resolve(options.projectDirectory);
	const shadowDirectory = path.resolve(options.shadowDirectory);
	const { project, tree } = parseProject(projectJson);
	const patches = options.patches.map(parsePatch);
	const scan = scanPackages({
		fileSystem,
		projectDirectory,
		targets: patches.map((patch) => {
			const files = patch.diffs.filter((diff) => !diff.isNew).map((diff) => diff.path);
			return { name: patch.name, files };
		}),
		tree,
	});
	const packageCopies = new Map<string, string>();
	for (const patch of patches) {
		for (const root of requireRoots(patch, scan.roots)) {
			packageCopies.set(root, writePatchedCopy({ fileSystem, patch, root, shadowDirectory }));
		}
	}

	rewriteMounts(scan.tree, { fileSystem, packageCopies, projectDirectory, shadowDirectory });
	const ignores = [
		...new Set([...readIgnores(project, "the Rojo project"), ...scan.nestedIgnores]),
	];
	const globIgnorePaths = ignores.length > 0 ? { globIgnorePaths: ignores } : {};
	return JSON.stringify({ ...project, ...globIgnorePaths, tree: scan.tree }, undefined, 2);
}

function parseProject(projectJson: string): { project: JSONObject; tree: RojoTreeNode } {
	const project = JSON.parse(projectJson);
	if (!isJsonObject(project) || !isRojoTreeNode(project["tree"])) {
		throw new ConfigError(
			"jestPatches: the Rojo project has no tree to patch.",
			"Give the Rojo project a tree, or turn jestPatches off.",
		);
	}

	return { project, tree: project["tree"] };
}

function parsePatch(file: JestPatchFile): JestPatch {
	const name = path.posix.basename(path.posix.dirname(file.path));
	return { name, diffs: parseGitDiff(file.text), source: file.path, text: file.text };
}

function requireRoots(patch: JestPatch, roots: ReadonlyMap<string, Set<string>>): Set<string> {
	const found = roots.get(patch.name);
	if (found === undefined) {
		const files = patch.diffs.map((diff) => diff.path).join(", ");
		const [kebab, pascal] = packageFolderNames(patch.name);
		throw new ConfigError(
			`jestPatches: no folder named "${kebab}" or "${pascal}" in the Rojo tree holds ${files} (patch ${patch.source}).`,
			"Mount the package as source files in the Rojo project, or turn jestPatches off.",
		);
	}

	return found;
}

function copyDirectory(fileSystem: FileSystem, { from, to }: { from: string; to: string }): void {
	fileSystem.mkdirSync(to, { recursive: true });
	const entries = fileSystem.readdirSync(from, { withFileTypes: true });
	for (const entry of entries) {
		const source = path.join(from, entry.name);
		const target = path.join(to, entry.name);
		if (isDirectory(fileSystem, source)) {
			copyDirectory(fileSystem, { from: source, to: target });
		} else {
			fileSystem.copyFileSync(source, target);
		}
	}
}

function applyPatch({
	fileSystem,
	patch,
	root,
	staging,
}: Except<PatchedCopy, "shadowDirectory"> & { staging: string }): void {
	for (const diff of patch.diffs) {
		const file = path.join(staging, diff.path);
		const source = diff.isNew ? "" : fileSystem.readFileSync(file, "utf-8");
		const result = applyFileDiff(source, diff);
		if ("failedHunk" in result) {
			throw new ConfigError(
				`jestPatches: patch ${patch.source} does not apply to ${path.join(root, diff.path)} at hunk "${result.failedHunk}".`,
				"The Jest Patches target one Jest release. Install that release, or turn jestPatches off.",
			);
		}

		fileSystem.writeFileSync(file, result.text);
	}
}

function writePatchedCopy({ fileSystem, patch, root, shadowDirectory }: PatchedCopy): string {
	const stamps = fileStamps(fileSystem, { directory: root, isRecursive: true });
	const key = contentKey([root, patch.source, patch.text, ...stamps]);
	const copy = path.join(shadowDirectory, `${patch.name}-${key}`);
	writeOnce(fileSystem, {
		fill: (staging) => {
			copyDirectory(fileSystem, { from: root, to: staging });
			applyPatch({ fileSystem, patch, root, staging });
		},
		target: copy,
	});
	return copy;
}
