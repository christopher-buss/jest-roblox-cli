import type { Mount, PathClassifier, RojoTreeNode } from "@isentinel/rojo-utils";

import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import { stripTsExtension } from "../../test-files/extensions.ts";
import type { ProjectConfigFile, ProjectEntry, ProjectTestConfig } from "../config-types.ts";
import type { TypecheckConfig } from "../resolved/resolve-typecheck-config.ts";
import type { ResolvedConfig } from "../resolved/resolved-config.ts";
import type { ProjectConfigInput } from "./config-file.ts";
import { loadProjectConfigFile } from "./config-file.ts";
import { createFsClassifier, resolveMounts } from "./mounts.ts";

const GLOB_CHARACTER = /[*?[{]/;
const GLOB_SYNTAX = /[\\*?[\]{}()]/g;

/** A project with its merged config, mounts and discovery patterns. */
export interface ResolvedProjectConfig {
	/** Root config with the project's overrides applied. */
	config: ResolvedConfig;
	/** Color from an object `displayName`. */
	displayColor?: string | undefined;
	/** Project name. */
	displayName: string;
	/** Root-prefixed `exclude` globs subtracted from discovery. */
	exclude?: Array<string> | undefined;
	/** Include patterns, with TS extensions, for filesystem discovery. */
	include: Array<string>;
	/** The output directory when the project has exactly one mount. */
	outDir?: string | undefined;
	/** DataModel paths Jest walks up from to discover test configs. */
	projects: Array<string>;
	/** FS↔DataModel pairs for stub generation and shadow sync. */
	rojoMounts: Array<Mount>;
	/** Luau-side testMatch patterns (extensions stripped). */
	testMatch: Array<string>;
	/** Raw per-project `test.typecheck`. */
	typecheck?: TypecheckConfig | undefined;
}

export interface StaticRootPattern {
	glob: string;
	root: string;
}

interface IncludeRoot {
	globs: Array<string>;
	root: string;
}

export function extractStaticRoot(pattern: string): StaticRootPattern {
	const firstGlobIndex = GLOB_CHARACTER.exec(pattern)?.index ?? -1;

	if (firstGlobIndex === -1) {
		const directory = path.posix.dirname(pattern);
		const base = path.posix.basename(pattern);
		return { glob: base, root: directory };
	}

	const prefix = pattern.slice(0, firstGlobIndex);
	const lastSlash = prefix.lastIndexOf("/");

	if (lastSlash === -1) {
		throw new Error("Include pattern must have a static directory prefix");
	}

	return {
		glob: pattern.slice(lastSlash + 1),
		root: pattern.slice(0, lastSlash),
	};
}

function extractProjectRoots(include: Array<string>): Array<IncludeRoot> {
	const rootMap = new Map<string, Array<string>>();

	for (const pattern of include) {
		const { glob, root } = extractStaticRoot(pattern);

		let globs = rootMap.get(root);
		if (globs === undefined) {
			globs = [];
			rootMap.set(root, globs);
		}

		globs.push(stripTsExtension(glob));
	}

	return Array.from(rootMap, ([root, globs]) => ({ globs, root }));
}

function escapeGlob(text: string): string {
	return text.replace(GLOB_SYNTAX, String.raw`\$&`);
}

function pathBelow(directory: string, target: string): string | undefined {
	if (target === directory) {
		return "";
	}

	return target.startsWith(`${directory}/`) ? target.slice(directory.length + 1) : undefined;
}

function anchoredTestMatch({ globs, root }: IncludeRoot, mounts: Array<Mount>): Array<string> {
	for (const { dataModelPath, fsPath } of mounts) {
		const below = pathBelow(fsPath, root);
		if (below === undefined) {
			continue;
		}

		const anchors = [dataModelPath, path.posix.basename(dataModelPath)].map((anchor) => {
			return path.posix.join(escapeGlob(anchor), escapeGlob(below));
		});
		return anchors.flatMap((anchor) => globs.map((glob) => `${anchor}/${glob}`));
	}

	return globs.map((glob) => (glob.includes("/") ? glob : `**/${glob}`));
}

function validateProjects(projects: Array<ProjectConfigFile>): Array<ProjectTestConfig> {
	const names = new Set<string>();
	const validated: Array<ProjectTestConfig> = [];

	for (const project of projects) {
		const name = displayNameOf(project);

		if (name === "") {
			throw new Error("Project must have a non-empty displayName");
		}

		if (names.has(name)) {
			throw new Error(`Duplicate project displayName: ${name}`);
		}

		names.add(name);

		const { include } = project;
		if (include === undefined || include.length === 0) {
			throw new Error(`Project "${name}" must have at least one include pattern`);
		}

		validated.push({ ...project, include });
	}

	return validated;
}

function applyProjectRoot(include: Array<string>, projectRoot: string | undefined): Array<string> {
	if (projectRoot === undefined) {
		return include;
	}

	return include.map((pattern) => path.posix.join(projectRoot, pattern));
}

const PROJECT_ONLY_KEYS: ReadonlySet<string> = new Set([
	"displayName",
	"exclude",
	"include",
	"outDir",
	"root",
]);

/** Project entries to resolve, with the frame they resolve in. */
export interface ProjectResolutionRequest extends ProjectResolutionFrame {
	/** Project paths or inline project configs. */
	readonly entries: Array<ProjectEntry>;
	/** Config each project inherits from. */
	readonly rootConfig: ResolvedConfig;
}

/** What project resolution reads besides the project configs. */
interface ProjectResolutionFrame extends ProjectConfigInput {
	/** Directory relative project paths resolve from. */
	cwd: string;
	/** File system the project configs are read from. */
	fileSystem: FileSystem;
	/** Rojo tree the projects map their files into. */
	rojoTree: RojoTreeNode;
}

export function assertKnownProjectNames(
	requested: ReadonlyArray<string>,
	available: ReadonlySet<string>,
): void {
	const unknown = requested.filter((name) => !available.has(name));
	if (unknown.length > 0) {
		throw new Error(
			`Unknown project name(s): ${unknown.join(", ")}. Available: ${[...available].join(", ")}`,
		);
	}
}

/**
 * Load, validate and resolve every project entry.
 *
 * @param options - Entries, root config, frame and load collaborators.
 * @returns The resolved projects, in entry order.
 * @rejects If a project fails to load, validate or map to mounts.
 */
export async function resolveAllProjects({
	cwd,
	entries,
	fileSystem,
	rojoTree,
	rootConfig,
	...seams
}: ProjectResolutionRequest): Promise<Array<ResolvedProjectConfig>> {
	const loaded: Array<ProjectConfigFile> = [];
	const input = { ...seams, fileSystem } satisfies ProjectConfigInput;

	for (const entry of entries) {
		if (typeof entry === "string") {
			loaded.push(await loadProjectConfigFile({ cwd, filePath: entry, input }));
		} else {
			loaded.push(entry.test);
		}
	}

	const projects = validateProjects(loaded);

	const classify = createFsClassifier(cwd, fileSystem);
	return projects.map((project) => {
		return resolveProjectConfig({ classify, project, rojoTree, rootConfig });
	});
}

function displayNameOf(project: ProjectConfigFile): string {
	return typeof project.displayName === "string" ? project.displayName : project.displayName.name;
}

function mergeProjectConfig(
	rootConfig: ResolvedConfig,
	project: ProjectTestConfig,
): ResolvedConfig {
	const merged = { ...rootConfig } satisfies ResolvedConfig;

	for (const [key, value] of Object.entries(project)) {
		if (value !== undefined && key !== "typecheck" && !PROJECT_ONLY_KEYS.has(key)) {
			Reflect.set(merged, key, value);
		}
	}

	return merged;
}

function resolveProjectConfig({
	classify,
	project,
	rojoTree,
	rootConfig,
}: {
	readonly classify: PathClassifier;
	readonly project: ProjectTestConfig;
	readonly rojoTree: RojoTreeNode;
	readonly rootConfig: ResolvedConfig;
}): ResolvedProjectConfig {
	const rootPrefixedInclude = applyProjectRoot(project.include, project.root);
	const rootPrefixedExclude = applyProjectRoot(project.exclude ?? [], project.root);
	const roots = extractProjectRoots(rootPrefixedInclude);

	const displayName = displayNameOf(project);
	const rojoMounts = resolveMounts({ classify, displayName, project, rojoTree, roots });
	const testMatch = [...new Set(roots.flatMap((root) => anchoredTestMatch(root, rojoMounts)))];

	const projects = rojoMounts.map((mount) => mount.dataModelPath);
	const singleMount = rojoMounts.length === 1 ? rojoMounts[0] : undefined;

	const config = mergeProjectConfig(rootConfig, project);

	const displayColor =
		typeof project.displayName === "string" ? undefined : project.displayName.color;

	return {
		config,
		displayColor,
		displayName,
		exclude: rootPrefixedExclude,
		include: rootPrefixedInclude,
		outDir: singleMount?.fsPath,
		projects,
		rojoMounts,
		testMatch,
		typecheck: project.typecheck,
	};
}
