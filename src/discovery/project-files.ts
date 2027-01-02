import * as path from "node:path";

import type { ResolvedProjectConfig } from "../config/projects/projects.ts";
import type { ResolvedTypecheckConfig } from "../config/resolved/resolve-typecheck-config.ts";
import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { type GlobCache, globSync } from "../paths/glob.ts";
import type { RelatedFileFilter } from "../related/related-tests.ts";
import { toTypeTestPattern } from "../test-files/test-file-kind.ts";
import { applyExcludes } from "./apply-excludes.ts";
import type { InstancePathResolver } from "./instance-path.ts";
import { narrowForLuauRun } from "./narrow-by-files.ts";
import { classifyTestFiles, filterByTestPathPattern } from "./test-files.ts";

export interface ProjectSelection {
	config: ResolvedConfig;
	discovered: number;
	runtimeCandidateCount: number;
	runtimeFiles: Array<string>;
	typeTestFiles: Array<string>;
}

export interface ProjectSelectionInput {
	fileSystem: FileSystem;
	filterRelated: RelatedFileFilter | undefined;
	globCache?: GlobCache | undefined;
	project: ResolvedProjectConfig;
	projectCliFiles: Array<string> | undefined;
	toInstancePath: InstancePathResolver;
	typecheck: ResolvedTypecheckConfig;
}

interface ProjectFiles {
	isPositional: boolean;
	runtimeCandidateCount: number;
	runtimeFiles: Array<string>;
	typeTestFiles: Array<string>;
}

export function selectProjectFiles(input: ProjectSelectionInput): ProjectSelection {
	const { filterRelated, project, toInstancePath, typecheck } = input;
	const discoveryConfig = buildDiscoveryConfig(project, typecheck);
	const { isPositional, runtimeCandidateCount, runtimeFiles, typeTestFiles } =
		discoverProjectFiles({
			...input,
			discoveryConfig,
		});

	const isFilterActive =
		isPositional ||
		filterRelated !== undefined ||
		discoveryConfig.testPathPattern !== undefined;
	const narrowed = { ...discoveryConfig, testMatch: project.testMatch };
	return {
		config: narrowForLuauRun({
			config: narrowed,
			filterActive: isFilterActive,
			runtimeFiles,
			toInstancePath,
		}),
		discovered: runtimeCandidateCount + typeTestFiles.length,
		runtimeCandidateCount,
		runtimeFiles,
		typeTestFiles,
	};
}

function buildDiscoveryConfig(
	project: ResolvedProjectConfig,
	typecheck: ResolvedTypecheckConfig,
): ResolvedConfig {
	return {
		...project.config,
		projects: project.projects,
		testMatch: typecheck.enabled
			? [...project.include, ...(typecheck.include ?? project.include.map(toTypeTestPattern))]
			: project.include,
	};
}

function keepSelected(
	files: Array<string>,
	{
		config,
		filterRelated,
	}: { config: ResolvedConfig; filterRelated: RelatedFileFilter | undefined },
): Array<string> {
	return (
		filterRelated?.(files, {
			rojoProjectPath: config.rojoProject,
			rootDirectory: config.rootDir,
		}) ?? files
	);
}

function matchesIgnore(pattern: string, file: string): boolean {
	const expression = new RegExp(pattern);
	return expression.test(file);
}

function discoverCandidates({
	discoveryConfig,
	fileSystem,
	globCache,
	projectCliFiles,
}: Pick<ProjectSelectionInput, "fileSystem" | "globCache" | "projectCliFiles"> & {
	discoveryConfig: ResolvedConfig;
}): { files: Array<string> } {
	const isPositional = projectCliFiles !== undefined && projectCliFiles.length > 0;
	if (isPositional) {
		return {
			files: projectCliFiles.map((file) => path.resolve(discoveryConfig.rootDir, file)),
		};
	}

	const matched = new Set(
		discoveryConfig.testMatch.flatMap((pattern) => {
			return globSync(pattern, {
				cache: globCache,
				cwd: discoveryConfig.rootDir,
				fileSystem,
			});
		}),
	);
	const files = matched
		.values()
		.filter((file) => {
			return discoveryConfig.testPathIgnorePatterns.every(
				(pattern) => !matchesIgnore(pattern, file),
			);
		})
		.toArray();
	return { files };
}

function classifyCandidates(
	input: ProjectSelectionInput & { discoveryConfig: ResolvedConfig },
): ReturnType<typeof classifyTestFiles> {
	return classifyTestFiles(discoverCandidates(input).files, input.typecheck);
}

function discoverProjectFiles(
	input: ProjectSelectionInput & { discoveryConfig: ResolvedConfig },
): ProjectFiles {
	const { discoveryConfig, filterRelated, project, projectCliFiles, typecheck } = input;
	const classified = classifyCandidates(input);

	const isPositional = (projectCliFiles?.length ?? 0) > 0;
	function include(files: Array<string>, exclude: Array<string> | undefined): Array<string> {
		return isPositional ? files : applyExcludes(files, exclude);
	}

	const runtimeCandidates = include(classified.runtimeFiles, project.exclude);
	return {
		isPositional,
		runtimeCandidateCount: runtimeCandidates.length,
		runtimeFiles: keepSelected(
			isPositional
				? runtimeCandidates
				: filterByTestPathPattern(runtimeCandidates, discoveryConfig.testPathPattern),
			{ config: discoveryConfig, filterRelated },
		),
		typeTestFiles: keepSelected(
			isPositional
				? classified.typeTestFiles
				: filterByTestPathPattern(
						include(classified.typeTestFiles, typecheck.exclude),
						discoveryConfig.testPathPattern,
					),
			{ config: discoveryConfig, filterRelated },
		),
	};
}
