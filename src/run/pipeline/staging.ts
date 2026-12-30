import type { ResolvedProjectConfig } from "../../config/projects/projects.ts";
import type { ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import { resolveCoverageLayout } from "../../coverage-data/coverage-layout.ts";
import type {
	BuildManifestProject,
	CoverageArtifacts,
} from "../../coverage-data/manifest/build-manifest.ts";
import { emitBuildManifest } from "../../coverage-data/manifest/build-manifest.ts";
import type { CoverageManifest } from "../../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { toCoverageArtifacts } from "../../shadow/prepare.ts";
import { stageProjectStubs, stubCacheRoot } from "../../staging/stage-stubs.ts";
import type { TimingCollector } from "../../timing/orchestration-collector.ts";
import { PREPARE_COVERAGE_SPAN } from "../../timing/span-names.ts";
import type { RunSeams } from "../seams.ts";
import { buildProjectCoveragePlan } from "./coverage-plan.ts";

export interface StagedRun extends StagedCoverage {
	cacheRoot: string;
	stagingMs: number;
}

export interface StageRunOptions {
	fileSystem: FileSystem;
	projects: Array<ResolvedProjectConfig>;
	rootConfig: ResolvedConfig;
	seams: CoverageSeams;
	timing: TimingCollector;
}

interface StagedCoverage {
	coverageArtifacts?: CoverageArtifacts | undefined;
	coverageManifest?: CoverageManifest | undefined;
	coverageMs: number;
	effectiveConfig: ResolvedConfig;
}

type CoverageSeams = Pick<RunSeams, "childProcess" | "prepareCoverage" | "tsconfigReader">;

export async function stageRunAsync({
	fileSystem,
	projects,
	rootConfig,
	seams,
	timing,
}: StageRunOptions): Promise<StagedRun> {
	const cacheRoot = stubCacheRoot(rootConfig.rootDir);
	const stubStagingMs = stageProjectStubs({
		fileSystem,
		packages: [{ cacheRoot, projects, rootDirectory: rootConfig.rootDir }],
		timing,
	});

	if (!rootConfig.collectCoverage) {
		return { cacheRoot, coverageMs: 0, effectiveConfig: rootConfig, stagingMs: stubStagingMs };
	}

	const { coverageStagingMs, ...coverage } = await timing.profileAsync(
		PREPARE_COVERAGE_SPAN,
		async () => {
			return prepareCoverageAsync({
				cacheRoot,
				fileSystem,
				projects,
				rootConfig,
				seams,
				timing,
			});
		},
	);
	return { cacheRoot, ...coverage, stagingMs: stubStagingMs + coverageStagingMs };
}

function toBuildManifestProjects(
	projects: Array<ResolvedProjectConfig>,
): Array<BuildManifestProject> {
	return projects.flatMap((project) => {
		return project.projects.map((projectDataModelPath) => {
			let manifestProject: BuildManifestProject = {
				displayName: project.displayName,
				projectDataModelPath,
				setupFiles: project.config.setupFiles ?? [],
				setupFilesAfterEnv: project.config.setupFilesAfterEnv ?? [],
				testMatch: project.testMatch,
			};
			if (project.config.jestPath !== undefined) {
				manifestProject = {
					...manifestProject,
					jestDataModelPath: project.config.jestPath,
				};
			}

			return manifestProject;
		});
	});
}

async function prepareCoverageAsync({
	cacheRoot,
	fileSystem,
	projects,
	rootConfig,
	seams,
	timing,
}: StageRunOptions & { cacheRoot: string }): Promise<
	StagedCoverage & { coverageStagingMs: number }
> {
	const coverage = await seams.prepareCoverage(rootConfig, {
		...buildProjectCoveragePlan({ cacheRoot, fileSystem, projects, rootConfig }),
		childProcess: seams.childProcess,
		fileSystem,
		timing,
		tsconfigReader: seams.tsconfigReader,
	});
	const artifacts = toCoverageArtifacts(coverage, toBuildManifestProjects(projects));
	if (artifacts.rebuilt) {
		const filePath = resolveCoverageLayout(rootConfig.rootDir).buildManifestPath;
		emitBuildManifest({ artifacts, filePath, fileSystem });
	}

	return {
		coverageArtifacts: artifacts,
		coverageManifest: coverage.manifest,
		coverageMs: coverage.instrumentMs,
		coverageStagingMs: coverage.stagingMs,
		effectiveConfig: { ...rootConfig, placeFile: coverage.placeFile },
	};
}
