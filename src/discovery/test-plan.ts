import * as path from "node:path";

import type { ResolvedProjectConfig } from "../config/projects/projects.ts";
import type {
	ResolvedTypecheckConfig,
	TypecheckCliOptions,
	TypecheckConfig,
} from "../config/resolved/resolve-typecheck-config.ts";
import { resolveTypecheckConfig } from "../config/resolved/resolve-typecheck-config.ts";
import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { AffectedSummary } from "../formatters/shared.ts";
import { luauParser } from "../luau/parser.ts";
import { createGlobCache, type GlobCache } from "../paths/glob.ts";
import { normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import type { PartialRun } from "../related/partial-run.ts";
import type { RelatedRun } from "../related/related-run.ts";
import { createRelatedFileFilter, type RelatedFileFilter } from "../related/related-tests.ts";
import { toTypeTestPattern } from "../test-files/test-file-kind.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import type {
	TsconfigMapping,
	TsconfigMappingCache,
	TsconfigReader,
} from "../tsconfig/tsconfig-mappings.ts";
import {
	createTsconfigMappingCache,
	resolveAllTsconfigMappings,
} from "../tsconfig/tsconfig-mappings.ts";
import type { TypecheckGroupEntry } from "../typecheck/typecheck-groups.ts";
import {
	createDataModelPathResolver,
	createInstancePathResolver,
	type InstancePathOptions,
} from "./instance-path.ts";
import { selectProjectFiles } from "./project-files.ts";

export interface EmptyRunPolicy {
	validationExitCode?: 2 | undefined;
	validationMessage?: string | undefined;
}

export interface PlanScope {
	emptyMessage: string;
	passWithNoTests: boolean;
	projects: Array<PlanProjectInput>;
	rootDirectory: string;
	typecheck: TypecheckConfig | undefined;
}

export interface PlanTestsInput<S extends PlanScope = PlanScope> {
	cliTypecheck: TypecheckCliOptions;
	fileSystem: FileSystem;
	partialRun?: (Partial<Pick<RelatedRun, "scope">> & PartialRun) | undefined;
	scopes: Array<S>;
	summaryRoot: string;
	timing?: TimingCollector | undefined;
	tsconfigReader: TsconfigReader;
}

export interface PlannedProject {
	config: ResolvedConfig;
	project: ResolvedProjectConfig;
	runtimeFiles: Array<string>;
	runtimeTestPaths: Array<string>;
	typecheck: ResolvedTypecheckConfig;
	typeTestFiles: Array<string>;
}

export interface PlannedScope<S extends PlanScope = PlanScope> {
	hasFoundTests: boolean;
	projects: Array<PlannedProject>;
	scope: S;
	totalRuntimeFiles: number;
}

export interface TestsPlan<S extends PlanScope = PlanScope> {
	affected?: AffectedSummary | undefined;
	emptiness?: EmptyRunPolicy | undefined;
	scopes: Array<PlannedScope<S>>;
	tsconfigCache: TsconfigMappingCache;
	typeTestEntries: Array<TypecheckGroupEntry>;
}

interface PlanProjectInput {
	cliFiles: ReadonlyArray<string> | undefined;
	config: ResolvedConfig;
	project: ResolvedProjectConfig;
}

interface DiscoveredProject {
	discovered: number;
	planned: PlannedProject;
	totalRuntimeFiles: number;
}

interface ResolvedProjectInput extends PlanProjectInput {
	typecheck: ResolvedTypecheckConfig;
}

interface ScopeContext {
	fileSystem: FileSystem;
	filterRelated: RelatedFileFilter | undefined;
	globCache: GlobCache;
	scope: PlanScope;
	tsconfigMappings: ReadonlyArray<TsconfigMapping>;
}

export const ANY_PROJECT_EMPTY = "No test files found in any project\n";

export function planTests<S extends PlanScope>(input: PlanTestsInput<S>): TestsPlan<S> {
	const filterRelated = relatedFilter(input);
	const tsconfigCache = createTsconfigMappingCache();
	const resolved = input.scopes.map((scope) => resolveScopeProjects(input.cliTypecheck, scope));
	const globCache = createGlobCache(
		resolved.flatMap(({ projects }) => {
			return projects.flatMap(({ project, typecheck }) => {
				return discoveryPatterns(project, typecheck);
			});
		}),
	);
	const scopes = resolved.map(({ projects, scope }) => {
		const tsconfigMappings = resolveAllTsconfigMappings({
			cache: tsconfigCache,
			fileSystem: input.fileSystem,
			projectRoot: scope.rootDirectory,
			tsconfigReader: input.tsconfigReader,
		});
		return planScope(
			{ fileSystem: input.fileSystem, filterRelated, globCache, scope, tsconfigMappings },
			projects,
		);
	});

	const plan = { scopes, tsconfigCache, typeTestEntries: collectTypeTestEntries(scopes) };
	return finishPlan(input, plan);
}

function deriveTypecheckInclude(runtimeInclude: ReadonlyArray<string>): Array<string> {
	return runtimeInclude.map(toTypeTestPattern);
}

function discoveryPatterns(
	project: ResolvedProjectConfig,
	typecheck: ResolvedTypecheckConfig,
): Array<string> {
	return typecheck.enabled
		? [...project.include, ...(typecheck.include ?? deriveTypecheckInclude(project.include))]
		: project.include;
}

function mountedPaths(
	{ scope, tsconfigMappings }: ScopeContext,
	{ config, project }: ResolvedProjectInput,
): InstancePathOptions {
	return {
		mountBase: scope.rootDirectory,
		mounts: project.rojoMounts,
		rootDirectory: config.rootDir,
		tsconfigMappings,
	};
}

function planProject(context: ScopeContext, input: ResolvedProjectInput): DiscoveredProject {
	const { config, project, typecheck } = input;
	const mounted = mountedPaths(context, input);
	const selected = selectProjectFiles({
		fileSystem: context.fileSystem,
		filterRelated: context.filterRelated,
		globCache: context.globCache,
		project: { ...project, config },
		projectCliFiles: input.cliFiles === undefined ? undefined : [...input.cliFiles],
		toInstancePath: createInstancePathResolver(mounted),
		typecheck,
	});
	const toTestPath = createDataModelPathResolver(mounted);
	return {
		discovered: selected.discovered,
		planned: {
			config: selected.config,
			project,
			runtimeFiles: selected.runtimeFiles,
			runtimeTestPaths: selected.runtimeFiles.map((file) => toTestPath(file) ?? file),
			typecheck,
			typeTestFiles: selected.typeTestFiles.map((file) => path.resolve(config.rootDir, file)),
		},
		totalRuntimeFiles: selected.runtimeCandidateCount,
	};
}

function planScope<S extends PlanScope>(
	context: ScopeContext & { scope: S },
	projects: Array<ResolvedProjectInput>,
): PlannedScope<S> {
	const planned = projects.map((project) => planProject(context, project));
	return {
		hasFoundTests: planned.some(({ discovered }) => discovered > 0),
		projects: planned.map((project) => project.planned),
		scope: context.scope,
		totalRuntimeFiles: planned.reduce((sum, project) => sum + project.totalRuntimeFiles, 0),
	};
}

function resolveScopeProjects<S extends PlanScope>(
	cliTypecheck: TypecheckCliOptions,
	scope: S,
): { projects: Array<ResolvedProjectInput>; scope: S } {
	const projects = scope.projects.map((input) => {
		return {
			...input,
			typecheck: resolveTypecheckConfig({
				cli: cliTypecheck,
				project: input.project.typecheck,
				root: scope.typecheck,
			}),
		};
	});
	return { projects, scope };
}

function collectTypeTestEntries(scopes: Array<PlannedScope>): Array<TypecheckGroupEntry> {
	return scopes.flatMap(({ projects, scope }) => {
		return projects
			.filter(({ typeTestFiles }) => typeTestFiles.length > 0)
			.map(({ typecheck, typeTestFiles }) => {
				return {
					cwd: scope.rootDirectory,
					files: typeTestFiles,
					ignoreSourceErrors: typecheck.ignoreSourceErrors,
					spawnTimeout: typecheck.spawnTimeout,
					tsconfig: typecheck.tsconfig,
				};
			});
	});
}

function relatedFilter(input: PlanTestsInput): RelatedFileFilter | undefined {
	return input.partialRun === undefined || input.timing === undefined
		? undefined
		: createRelatedFileFilter({
				fileSystem: input.fileSystem,
				parser: luauParser,
				relatedFiles: input.partialRun.files,
				scope: input.partialRun.scope,
				timing: input.timing,
				tsconfigReader: input.tsconfigReader,
			});
}

function judgeEmptiness({
	scopes,
	typeTestEntries,
}: Pick<TestsPlan, "scopes" | "typeTestEntries">): EmptyRunPolicy | undefined {
	const failing = scopes
		.filter(({ hasFoundTests, scope }) => !hasFoundTests && !scope.passWithNoTests)
		.map(({ scope }) => scope.emptyMessage);
	if (failing.length > 0) {
		return { validationExitCode: 2, validationMessage: failing.join("") };
	}

	const hasRuntimeFiles = scopes.some(({ projects }) => {
		return projects.some(({ runtimeFiles }) => runtimeFiles.length > 0);
	});
	if (hasRuntimeFiles || typeTestEntries.length > 0) {
		return undefined;
	}

	return scopes.every(({ scope }) => scope.passWithNoTests)
		? {}
		: { validationExitCode: 2, validationMessage: ANY_PROJECT_EMPTY };
}

function summarizeAffected(
	{ partial, root }: { partial: PartialRun; root: string },
	plan: TestsPlan,
): AffectedSummary {
	const cause =
		partial.kind === "changed"
			? { kind: partial.kind, since: partial.since }
			: {
					files: partial.files.map((file) => {
						return normalizeWindowsPath(path.relative(root, file));
					}),
					kind: partial.kind,
				};
	return {
		affected: plan.scopes
			.flatMap((scope) => scope.projects)
			.reduce((sum, project) => sum + project.runtimeFiles.length, 0),
		cause,
		total: plan.scopes.reduce((sum, scope) => sum + scope.totalRuntimeFiles, 0),
	};
}

function finishPlan<S extends PlanScope>(
	input: PlanTestsInput<S>,
	plan: TestsPlan<S>,
): TestsPlan<S> {
	const partial = input.partialRun;
	const emptiness = judgeEmptiness(plan);
	if (partial === undefined) {
		return { ...plan, emptiness };
	}

	const reached =
		partial.kind === "changed"
			? `the files changed since ${partial.since}`
			: "the related files";
	return {
		...plan,
		affected: summarizeAffected({ partial, root: input.summaryRoot }, plan),
		emptiness:
			emptiness !== undefined && emptiness.validationExitCode === undefined
				? { validationMessage: `No test files reach ${reached}, exiting with code 0\n` }
				: emptiness,
	};
}
