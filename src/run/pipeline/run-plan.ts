import type { ResolvedProjectConfig } from "../../config/projects/projects.ts";
import type { TypecheckCliOptions } from "../../config/resolved/resolve-typecheck-config.ts";
import type { ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type {
	EmptyRunPolicy,
	PlannedProject,
	PlanScope,
	TestsPlan,
} from "../../discovery/test-plan.ts";
import { ANY_PROJECT_EMPTY, planTests } from "../../discovery/test-plan.ts";
import type { ConfiguredJob } from "../../executor/executor-types.ts";
import { buildPlannedJob } from "../../executor/planned-job.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { RunProgress } from "../../progress/run-progress.ts";
import type { RelatedRun } from "../../related/related-run.ts";
import { mountsWithoutUserConfig } from "../../staging/stubs/files.ts";
import type { TimingCollector } from "../../timing/orchestration-collector.ts";
import type { TsconfigMappingCache } from "../../tsconfig/tsconfig-mappings.ts";
import type { TypecheckGroupEntry } from "../../typecheck/typecheck-groups.ts";
import type { RunSeams } from "../seams.ts";

export interface TestPlan {
	affected?: import("../../formatters/shared.ts").AffectedSummary | undefined;
	emptiness?: EmptyRunPolicy | undefined;
	jobs: Array<ConfiguredJob>;
	matchedRuntimeFiles: Array<string>;
	projects: Array<ResolvedProjectConfig>;
	runtimeTestPaths: Array<Array<string>>;
	tsconfigCache: TsconfigMappingCache;
	typeTestEntries: Array<TypecheckGroupEntry>;
}

export interface RunDiscovery extends DiscoveryFilters {
	fileSystem: FileSystem;
	progress: RunProgress;
	seams: Pick<RunSeams, "childProcess" | "tsconfigReader">;
	timing: TimingCollector;
}

interface DiscoveryFilters {
	cliFiles: Array<string> | undefined;
	cliTypecheck: TypecheckCliOptions;
	fileBase: string;
	filesByProject?: ReadonlyMap<string, Array<string>> | undefined;
	partialRun: RelatedRun | undefined;
	projects: Array<ResolvedProjectConfig>;
	rootConfig: ResolvedConfig;
}

export function buildTestPlan(input: RunDiscovery): TestPlan {
	return input.timing.profile("collectPendingJobs", () => {
		const planned = planTests({
			cliTypecheck: input.cliTypecheck,
			fileSystem: input.fileSystem,
			partialRun: input.partialRun,
			scopes: [toPlanScope(input)],
			summaryRoot: input.rootConfig.rootDir,
			timing: input.timing,
			tsconfigReader: input.seams.tsconfigReader,
		});
		return {
			...collectJobs(input, planned),
			affected: planned.affected,
			emptiness: planned.emptiness,
			tsconfigCache: planned.tsconfigCache,
			typeTestEntries: planned.typeTestEntries,
		};
	});
}

function toPlanScope({ cliFiles, filesByProject, projects, rootConfig }: RunDiscovery): PlanScope {
	return {
		emptyMessage: ANY_PROJECT_EMPTY,
		passWithNoTests: rootConfig.passWithNoTests,
		projects: projects.map((project) => {
			return {
				cliFiles: filesByProject?.get(project.displayName) ?? cliFiles,
				config: { ...project.config, projects: project.projects },
				project,
			};
		}),
		rootDirectory: rootConfig.rootDir,
		typecheck: rootConfig.typecheck,
	};
}

function planJob(
	{ fileSystem, rootConfig, seams, timing }: RunDiscovery,
	{ planned, tsconfigCache }: { planned: PlannedProject; tsconfigCache: TsconfigMappingCache },
): ReturnType<typeof buildPlannedJob> {
	return buildPlannedJob({
		fileSystem,
		planned,
		runnerTiming: timing.enabled,
		runtimeInjectionPaths: mountsWithoutUserConfig({
			fileSystem,
			mounts: planned.project.rojoMounts,
			rootDirectory: rootConfig.rootDir,
		}).map((mount) => mount.dataModelPath),
		tsconfigCache,
		tsconfigReader: seams.tsconfigReader,
	});
}

function collectJobs(
	discovery: RunDiscovery,
	{ scopes, tsconfigCache }: TestsPlan,
): Pick<TestPlan, "jobs" | "matchedRuntimeFiles" | "projects" | "runtimeTestPaths"> {
	const jobs: Array<ConfiguredJob> = [];
	const runtimeTestPaths: Array<Array<string>> = [];
	const projects = scopes
		.flatMap((scope) => scope.projects)
		.map((planned) => {
			if (planned.runtimeFiles.length === 0) {
				return planned.project;
			}

			const { job, project } = planJob(discovery, { planned, tsconfigCache });
			jobs.push(job);
			runtimeTestPaths.push(planned.runtimeTestPaths);
			return project;
		});
	return {
		jobs,
		matchedRuntimeFiles: jobs.flatMap((job) => job.testFiles),
		projects,
		runtimeTestPaths,
	};
}
