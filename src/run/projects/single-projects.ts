import type { RojoTreeNode } from "@isentinel/rojo-utils";
import { loadRojoProject } from "@isentinel/rojo-utils";

import type { ResolvedProjectConfig } from "../../config/projects/projects.ts";
import { requireRojoProject } from "../../config/projects/rojo-project.ts";
import type { TypecheckCliOptions } from "../../config/resolved/resolve-typecheck-config.ts";
import { resolveTypecheckConfig } from "../../config/resolved/resolve-typecheck-config.ts";
import type { ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import { resolveAllSetupFilePaths } from "../../config/setup/setup-resolver.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { TimingCollector } from "../../timing/orchestration-collector.ts";
import type { RunSeams } from "../seams.ts";
import { buildImplicitProject } from "./implicit-project.ts";

export interface ResolveRunProjectsInput {
	cliTypecheck: TypecheckCliOptions;
	fileSystem: FileSystem;
	rootConfig: ResolvedConfig;
	seams: Pick<
		RunSeams,
		"childProcess" | "createSetupResolver" | "resolveAllProjects" | "tsconfigReader"
	>;
	timing: TimingCollector;
}

export function readRunRojoTree({
	cliTypecheck,
	fileSystem,
	rootConfig,
}: Pick<ResolveRunProjectsInput, "cliTypecheck" | "fileSystem" | "rootConfig">):
	| RojoTreeNode
	| undefined {
	const typecheck = resolveTypecheckConfig({ cli: cliTypecheck, root: rootConfig.typecheck });
	return typecheck.only ? undefined : loadRojoTree(rootConfig, fileSystem);
}

export async function resolveRunProjectsAsync(
	context: ResolveRunProjectsInput,
): Promise<Array<ResolvedProjectConfig>> {
	const projects = await resolveProjectConfigsAsync(context);
	context.timing.profile("resolveSetupFilePaths", () => {
		resolveAllSetupFilePaths({
			configs: projects.map((project) => project.config),
			createSetupResolver: context.seams.createSetupResolver,
			readers: {
				fileSystem: context.fileSystem,
				tsconfigReader: context.seams.tsconfigReader,
			},
			sourceOf: (config) => {
				return {
					configDirectory: config.rootDir,
					rojoConfigPath: requireRojoProject(config),
				};
			},
		});
	});
	return projects;
}

function loadRojoTree(config: ResolvedConfig, fileSystem: FileSystem): RojoTreeNode {
	return loadRojoProject(requireRojoProject(config), fileSystem).tree;
}

function resolveImplicitProject({
	cliTypecheck,
	fileSystem,
	rootConfig,
	seams,
	timing,
}: ResolveRunProjectsInput): ResolvedProjectConfig {
	const typecheck = resolveTypecheckConfig({ cli: cliTypecheck, root: rootConfig.typecheck });
	const rojoTree = typecheck.only
		? undefined
		: timing.profile("loadRojoTree", () => loadRojoTree(rootConfig, fileSystem));
	return buildImplicitProject({
		config: rootConfig,
		fileSystem,
		rojoTree,
		tsconfigReader: seams.tsconfigReader,
	});
}

async function resolveProjectConfigsAsync(
	context: ResolveRunProjectsInput,
): Promise<Array<ResolvedProjectConfig>> {
	const { fileSystem, rootConfig, seams, timing } = context;
	const rawProjects = rootConfig.projects;
	if (rawProjects === undefined || rawProjects.length === 0) {
		return [resolveImplicitProject(context)];
	}

	const rojoTree = timing.profile("loadRojoTree", () => loadRojoTree(rootConfig, fileSystem));
	return timing.profileAsync("resolveAllProjects", async () => {
		return seams.resolveAllProjects({
			childProcess: seams.childProcess,
			cwd: rootConfig.rootDir,
			entries: rawProjects,
			fileSystem,
			rojoTree,
			rootConfig,
			tsconfigReader: seams.tsconfigReader,
		});
	});
}
