import * as path from "node:path";

import type { AttributionResult } from "../attribution/attribution.ts";
import { applyAttribution, mergeAttribution } from "../attribution/attribution.ts";
import { mergeCliWithConfig } from "../config/merge/merge.ts";
import type { ResolvedProjectConfig } from "../config/projects/projects.ts";
import { requireRojoProject, withRojoProject } from "../config/projects/rojo-project.ts";
import type { CliOptions, ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { CoverageLayout } from "../coverage-data/coverage-layout.ts";
import { resolveCoverageLayout } from "../coverage-data/coverage-layout.ts";
import type {
	BuildManifestArtifact,
	BuildManifestProject,
	CoverageArtifacts,
} from "../coverage-data/manifest/build-manifest.ts";
import { emitBuildManifest } from "../coverage-data/manifest/build-manifest.ts";
import type { CoverageManifest } from "../coverage-data/manifest/manifest.ts";
import { readManifest, writeManifest } from "../coverage-data/manifest/manifest.ts";
import { mergeRawCoverage } from "../coverage-data/raw/merge-raw-coverage.ts";
import type { RawCoverageData } from "../coverage-data/raw/raw-coverage.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { InstrumentUniverse } from "../instrument/instrument-universe.ts";
import { NOOP_RUN_PROGRESS, type RunProgress } from "../progress/run-progress.ts";
import type { ProjectResult } from "../results/run-result-types.ts";
import { runProjectLayoutAsync } from "../run/projects/project-layout.ts";
import { resolveRunProjectsAsync } from "../run/projects/single-projects.ts";
import type { RunEntryOptions } from "../run/run-entry-options.ts";
import { readTimingSetting, settleRunEntry } from "../run/run-entry-options.ts";
import type { RunSeams } from "../run/seams.ts";
import { buildPlaceAsync } from "../staging/place/place-builder.ts";
import { stubCacheRoot } from "../staging/stage-stubs.ts";
import { collectStubMounts } from "../staging/stubs/stubs.ts";
import type { UnwrappedPackageDescriptor } from "../staging/synthesizer/synthesizer.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import { createTimingCollector, NOOP_TIMING_COLLECTOR } from "../timing/orchestration-collector.ts";
import { computePlaceContentId } from "./place-content-id.ts";

/** Places, coverage data and manifest paths of one artifact run. */
export interface ArtifactBundle {
	/** Build id shared by both places and the sibling manifests. */
	buildId: string;
	/** The Build Manifest's path. */
	buildManifestPath: string;
	/** The uninstrumented Clean Place. */
	cleanPlace: BuildManifestArtifact;
	/** Coverage hit data from the instrumented run, if any. */
	coverageData?: RawCoverageData | undefined;
	/** The coverage-data sibling manifest's path. */
	coverageManifestPath: string;
	/** The Coverage-Instrumented Place. */
	coveragePlace: BuildManifestArtifact;
	/** Per-project DataModel paths the kernel consumes. */
	projects: Array<BuildManifestProject>;
	/** Globs, relative to the root directory, of the test files that ran. */
	testInclude: Array<string>;
}

/** Options for `prepareArtifactsAsync`. */
export interface PrepareArtifactsOptions extends RunEntryOptions {
	/** Instrument universe passed to the coverage step, if set. */
	instrumentUniverse?: InstrumentUniverse | undefined;
	/** Run only the projects with these names. Absent runs every project. */
	projects?: Array<string> | undefined;
	/** Print the `[TIMING]` report. */
	timingReport?: boolean | undefined;
}

interface ProduceArtifactsOptions extends Required<RunEntryOptions> {
	config: ResolvedConfig;
	progress: RunProgress;
	projectNames: Array<string> | undefined;
	timing: TimingCollector;
}

/**
 * Build both places, run the instrumented suite, and emit the Build Manifest.
 * @param config - Resolved config for the run.
 * @param options - Optional seams and instrument universe.
 * @returns Both places, coverage data and the manifest paths.
 */
export async function prepareArtifactsAsync(
	config: ResolvedConfig,
	{
		instrumentUniverse,
		projects,
		timingReport = readTimingSetting(),
		...options
	}: PrepareArtifactsOptions = {},
): Promise<ArtifactBundle> {
	const { fileSystem, seams } = settleRunEntry(options);
	const timing = createTimingCollector({ enabled: timingReport });
	try {
		return await produceArtifactsAsync({
			config: withRojoProject(config, fileSystem),
			fileSystem,
			progress: NOOP_RUN_PROGRESS,
			projectNames: projects,
			seams: withInstrumentUniverse(seams, instrumentUniverse),
			timing,
		});
	} finally {
		timing.flushTimingReport();
	}
}

function withInstrumentUniverse(
	seams: RunSeams,
	instrumentUniverse: InstrumentUniverse | undefined,
): RunSeams {
	if (instrumentUniverse === undefined) {
		return seams;
	}

	return {
		...seams,
		prepareCoverage: async (config, options) => {
			return seams.prepareCoverage(config, { ...options, instrumentUniverse });
		},
	};
}

function requireCoverageArtifacts(
	coverageArtifacts: CoverageArtifacts | undefined,
): CoverageArtifacts {
	if (coverageArtifacts === undefined) {
		throw new Error(
			"prepareArtifacts: the coverage run produced no artifacts. Ensure the project has runtime tests and that `test.typecheck.only` is not set.",
		);
	}

	return coverageArtifacts;
}

function requireCoverageManifest(manifestPath: string, fileSystem: FileSystem): CoverageManifest {
	const read = readManifest(manifestPath, fileSystem);
	if (read.kind !== "ok") {
		throw new Error(
			`prepareArtifacts: could not read the coverage manifest at ${manifestPath}, so the Clean Place has no build to be stamped with.`,
		);
	}

	return read.manifest;
}

function writeManifestAttribution({
	attribution,
	fileSystem,
	layout,
	manifest,
}: {
	attribution: AttributionResult | undefined;
	fileSystem: FileSystem;
	layout: CoverageLayout;
	manifest: CoverageManifest;
}): void {
	if (attribution === undefined) {
		return;
	}

	writeManifest({
		filePath: layout.manifestPath,
		fileSystem,
		manifest: applyAttribution(manifest, attribution),
	});
}

async function resolveSelectedProjectsAsync(
	config: ResolvedConfig,
	{
		fileSystem,
		projectNames,
		seams,
	}: Pick<ProduceArtifactsOptions, "fileSystem" | "projectNames" | "seams">,
): Promise<Array<ResolvedProjectConfig>> {
	const projects = await resolveRunProjectsAsync({
		cliTypecheck: {},
		fileSystem,
		rootConfig: config,
		seams,
		timing: NOOP_TIMING_COLLECTOR,
	});
	return projectNames === undefined
		? projects
		: projects.filter(({ displayName }) => projectNames.includes(displayName));
}

async function buildCleanPlaceAsync({
	config,
	contentId,
	entry,
	projects,
}: {
	config: ResolvedConfig;
	contentId: string;
	entry: Required<RunEntryOptions>;
	projects: Array<ResolvedProjectConfig>;
}): Promise<BuildManifestArtifact> {
	const { fileSystem, seams } = entry;
	const layout = resolveCoverageLayout(config.rootDir);
	const descriptor = {
		rojoProjectPath: requireRojoProject(config),
		stubMounts: collectStubMounts({ cacheRoot: stubCacheRoot(config.rootDir), projects }),
	} satisfies UnwrappedPackageDescriptor;

	const { artifact } = await buildPlaceAsync({
		childProcess: seams.childProcess,
		contentId,
		fileSystem,
		jestPatches: config.jestPatches,
		packages: [descriptor],
		placeFile: path.join(layout.placeDirectory, "clean.rbxl"),
		projectFile: path.join(layout.placeDirectory, "clean.project.json"),
		wrap: false,
	});
	return artifact;
}

function foldProjectCoverage(projectResults: Array<ProjectResult>): {
	attribution: AttributionResult | undefined;
	coverageData: RawCoverageData | undefined;
} {
	let attribution: AttributionResult | undefined;
	let coverageData: RawCoverageData | undefined;

	for (const { result } of projectResults) {
		coverageData = mergeRawCoverage(coverageData, result.coverageData);
		if (result.attribution !== undefined) {
			attribution =
				attribution === undefined
					? result.attribution
					: mergeAttribution(attribution, result.attribution);
		}
	}

	return { attribution, coverageData };
}

async function runCoverageAsync({
	config,
	projectNames,
	...entry
}: ProduceArtifactsOptions): Promise<{
	merged: ResolvedConfig;
	result: Awaited<ReturnType<typeof runProjectLayoutAsync>>;
}> {
	const cli = { project: projectNames } satisfies CliOptions;
	const merged = mergeCliWithConfig(cli, {
		...config,
		collectCoverage: true,
		collectPerTestCoverage: true,
	});
	return { merged, result: await runProjectLayoutAsync({ cli, rootConfig: merged, ...entry }) };
}

async function produceArtifactsAsync(options: ProduceArtifactsOptions): Promise<ArtifactBundle> {
	const { fileSystem } = options;
	const { merged, result } = await runCoverageAsync(options);
	const artifacts = requireCoverageArtifacts(result.coverageArtifacts);
	const layout = resolveCoverageLayout(merged.rootDir);
	const coverageManifest = requireCoverageManifest(layout.manifestPath, fileSystem);
	const selected = await resolveSelectedProjectsAsync(merged, options);
	const cleanPlace = await buildCleanPlaceAsync({
		config: merged,
		contentId: computePlaceContentId(coverageManifest),
		entry: options,
		projects: selected,
	});

	emitBuildManifest({ artifacts, cleanPlace, filePath: layout.buildManifestPath, fileSystem });

	const { attribution, coverageData } = foldProjectCoverage(result.projectResults);
	writeManifestAttribution({ attribution, fileSystem, layout, manifest: coverageManifest });

	return {
		buildId: artifacts.buildId,
		buildManifestPath: layout.buildManifestPath,
		cleanPlace,
		coverageData,
		coverageManifestPath: layout.manifestPath,
		coveragePlace: artifacts.coveragePlace,
		projects: artifacts.projects,
		testInclude: selected.flatMap(({ include }) => include),
	};
}
