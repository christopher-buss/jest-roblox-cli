import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as path from "node:path";
import process from "node:process";

import { requireRojoProject } from "../config/projects/rojo-project.ts";
import { pickCoverageSettings } from "../config/resolved/coverage-settings.ts";
import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { CoverageLayout } from "../coverage-data/coverage-layout.ts";
import { resolveCoverageLayout } from "../coverage-data/coverage-layout.ts";
import type {
	BuildManifestArtifact,
	BuildManifestFileRecord,
	BuildManifestProject,
	CoverageArtifacts,
} from "../coverage-data/manifest/build-manifest.ts";
import { toBuildManifestFiles } from "../coverage-data/manifest/build-manifest.ts";
import type { CoverageManifest } from "../coverage-data/manifest/manifest.ts";
import { writeManifest } from "../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { WORK_DIRECTORY } from "../file-system/work-directory.ts";
import { createCopyIgnoreMatcher } from "../instrument/discover-files.ts";
import type { FileOriginResolver } from "../instrument/file-origin.ts";
import { resolveConfiguredOrigins } from "../instrument/file-origin.ts";
import type { DeclaredUniverse, InstrumentUniverse } from "../instrument/instrument-universe.ts";
import { createInstrumentUniverse } from "../instrument/instrument-universe.ts";
import type { Instrumenter } from "../instrument/instrumenter.ts";
import { nodeInstrumenter } from "../instrument/instrumenter.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import { NOOP_RUN_PROGRESS } from "../progress/run-progress.ts";
import { tryComputeRojoInputsHashAsync } from "../staging/place/rojo-inputs.ts";
import { buildStagedPlaceAsync } from "../staging/staged-place.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import { NOOP_TIMING_COLLECTOR } from "../timing/orchestration-collector.ts";
import type { TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import { toPathRedirects } from "./roots/coverage-root.ts";
import { narrowConfiguredRoots } from "./roots/luau-roots.ts";
import type { NarrowedMount } from "./roots/narrow-roots.ts";
import type { ShadowBake } from "./spine.ts";
import { createShadowLayout } from "./spine.ts";
import type { ShadowTree } from "./tree/tree.ts";
import { createCoverageManifest, prepareShadowTree } from "./tree/tree.ts";

const INPUT_DIGEST_PATH = `${WORK_DIRECTORY}/input-digests`;

/** What a coverage run's preparation produced. */
export interface PrepareCoverageResult {
	/** Shared UUID for the sibling Build + Coverage manifests. */
	buildId: string;
	/** The instrumented place this run resolved (built fresh or reused). */
	coveragePlace: BuildManifestArtifact;
	/** SHA-256 of each compiled `.luau`, for the caller's Build Manifest. */
	files: Record<string, BuildManifestFileRecord>;
	/** Host time spent instrumenting into the shadow tree. */
	instrumentMs: number;
	/** The Coverage Manifest this run wrote. */
	manifest: CoverageManifest;
	/** Path of the instrumented place file. */
	placeFile: string;
	/** Whether the place was rebuilt this run rather than reused. */
	rebuilt: boolean;
	/** Host time spent on the stub bake, reuse gate and place build. */
	stagingMs: number;
}

/** Injectable seams and run inputs for {@link prepareCoverageAsync}. */
export interface PrepareCoverageOptions {
	/** What this run writes into the shadow before the place is built. */
	bake?: ShadowBake | undefined;
	/** What launches rojo for the place build. */
	childProcess: ChildProcessRunner;
	/** Effective include globs; defaults to `collectCoverageFrom`. */
	coverageInclude?: Array<string> | undefined;
	/** Where the shadow is built. Defaults to the real filesystem. */
	fileSystem: FileSystem;
	/** What writes the instrumented twins. Defaults to the real one. */
	instrumenter?: Instrumenter | undefined;
	/** Universe to instrument; resolved from the config when omitted. */
	instrumentUniverse?: InstrumentUniverse | undefined;
	/** The run's timing collector. */
	timing?: TimingCollector | undefined;
	/** How a tsconfig is read. Defaults to the real one. */
	tsconfigReader: TsconfigReader;
}

interface CoverageInputs {
	fileSystem: FileSystem;
	layout: CoverageLayout;
	narrowed: Array<NarrowedMount>;
	origins: FileOriginResolver | undefined;
	rojoInputsHash: string | undefined;
	rojoProjectPath: string;
	universe: InstrumentUniverse | undefined;
}

interface InstrumentedCoverage {
	inputs: CoverageInputs;
	shadow: ShadowTree;
}

interface CoverageInputSources {
	config: ResolvedConfig;
	coverageInclude: Array<string> | undefined;
	fileSystem: FileSystem;
	instrumentUniverse: InstrumentUniverse | undefined;
	tsconfigReader: TsconfigReader;
}

type BakedCoveragePlace = Pick<
	PrepareCoverageResult,
	"buildId" | "coveragePlace" | "files" | "manifest" | "placeFile" | "rebuilt"
>;

interface BakeCoveragePlaceOptions {
	bake: ShadowBake | undefined;
	childProcess: ChildProcessRunner;
	config: ResolvedConfig;
	instrumented: InstrumentedCoverage;
	timing: TimingCollector;
}

export function toCoverageArtifacts(
	result: PrepareCoverageResult,
	projects: Array<BuildManifestProject>,
): CoverageArtifacts {
	return {
		buildId: result.buildId,
		coveragePlace: result.coveragePlace,
		files: result.files,
		generatedAt: result.manifest.generatedAt,
		projects,
		rebuilt: result.rebuilt,
	};
}

/**
 * Instrument the configured Luau roots into the shadow and bake or reuse the
 * coverage place.
 * @param config - Resolved run config.
 * @param options - Injectable seams and run inputs.
 * @returns The place, manifest and timings for the instrument and staging
 *   phases.
 */
export async function prepareCoverageAsync(
	config: ResolvedConfig,
	{
		bake,
		childProcess,
		coverageInclude,
		fileSystem,
		instrumenter = nodeInstrumenter,
		instrumentUniverse,
		timing = NOOP_TIMING_COLLECTOR,
		tsconfigReader,
	}: PrepareCoverageOptions,
): Promise<PrepareCoverageResult> {
	const { elapsedMs: instrumentMs, value: instrumented } = await timing.profileTimedAsync(
		"instrumentSources",
		async () => {
			const sources = {
				config,
				coverageInclude,
				fileSystem,
				instrumentUniverse,
				tsconfigReader,
			};
			return instrumentAsync(sources, { bake, instrumenter, timing });
		},
	);

	const { elapsedMs: stagingMs, value: baked } = await timing.profileTimedAsync(
		"bakeCoveragePlace",
		async () => bakeCoveragePlaceAsync({ bake, childProcess, config, instrumented, timing }),
	);

	return { ...baked, instrumentMs, stagingMs };
}

async function resolveRojoInputsHashAsync({
	config,
	fileSystem,
	luauRoots,
	rojoProjectPath,
}: {
	config: ResolvedConfig;
	fileSystem: FileSystem;
	luauRoots: Array<string>;
	rojoProjectPath: string;
}): Promise<string | undefined> {
	return tryComputeRojoInputsHashAsync({
		digestCacheFile: path.join(config.rootDir, INPUT_DIGEST_PATH),
		fileSystem,
		luauRoots,
		rojoProjectPath,
		rootDirectory: config.rootDir,
	});
}

function resolveUniverse({
	config,
	coverageInclude,
	fileSystem,
}: Pick<CoverageInputSources, "config" | "coverageInclude" | "fileSystem">): DeclaredUniverse {
	const settings = {
		coverageOwnership: config.coverageOwnership,
		ignore: config.coveragePathIgnorePatterns,
		include: coverageInclude ?? config.collectCoverageFrom,
		rootDir: config.rootDir,
	};
	const origins = resolveConfiguredOrigins(settings, fileSystem);
	return { origins, universe: createInstrumentUniverse({ ...settings, origins }, fileSystem) };
}

async function resolveCoverageInputsAsync({
	config,
	coverageInclude,
	fileSystem,
	instrumentUniverse,
	tsconfigReader,
}: CoverageInputSources): Promise<CoverageInputs> {
	const rojoProjectPath = requireRojoProject(config);
	const isCopyIgnored = createCopyIgnoreMatcher(config.coverageCopyIgnorePatterns);
	const declared = resolveUniverse({ config, coverageInclude, fileSystem });
	const universe = instrumentUniverse ?? declared.universe;
	const rootSources = {
		config,
		fileSystem,
		isCopyIgnored,
		rojoProjectPath,
		tsconfigReader,
		universe,
	};
	const narrowed = narrowConfiguredRoots(rootSources);
	const luauRoots = narrowed.flatMap((entry) => entry.roots);
	const hash = await resolveRojoInputsHashAsync({ ...rootSources, luauRoots });

	return {
		fileSystem,
		layout: resolveCoverageLayout(config.rootDir),
		narrowed,
		origins: declared.origins,
		rojoInputsHash: hash,
		rojoProjectPath,
		universe,
	};
}

async function instrumentAsync(
	sources: CoverageInputSources,
	{
		bake,
		instrumenter,
		timing,
	}: { bake: ShadowBake | undefined; instrumenter: Instrumenter; timing: TimingCollector },
): Promise<InstrumentedCoverage> {
	const inputs = await resolveCoverageInputsAsync(sources);
	const shadow = prepareShadowTree({
		fileSystem: sources.fileSystem,
		instrumenter,
		isBakeOwned: bake?.isBakeOwned,
		manifestLabel: "Previous coverage manifest",
		manifestPath: inputs.layout.manifestPath,
		narrowed: inputs.narrowed,
		origins: inputs.origins,
		settings: pickCoverageSettings(sources.config),
		shadowRoot: inputs.layout.shadowRoot,
		sourcePrefix: inputs.layout.rootPrefix,
		timing,
		universe: inputs.universe,
	});
	return { inputs, shadow };
}

function coverageBuildManifest(
	{ inputs, shadow }: InstrumentedCoverage,
	rebuilt: boolean,
): CoverageManifest {
	if (!rebuilt) {
		const previous = shadow.previousManifest;
		assert(previous !== undefined);
		process.stderr.write(`Reusing cached coverage place (built ${previous.generatedAt})\n`);
		return previous;
	}

	return createCoverageManifest(shadow, {
		buildId: crypto.randomUUID(),
		placeFilePath: inputs.layout.placeFile,
		rojoInputsHash: inputs.rojoInputsHash,
	});
}

async function stageCoveragePlaceAsync({
	bake,
	childProcess,
	config,
	instrumented: { inputs, shadow },
	timing,
}: BakeCoveragePlaceOptions): ReturnType<typeof buildStagedPlaceAsync> {
	const { fileSystem, layout } = inputs;
	const shadowLayout = createShadowLayout(layout.shadowRoot, inputs.narrowed);
	const hasBakeChanges = bake?.run(shadowLayout) ?? false;
	const hasRojoDrift =
		inputs.rojoInputsHash !== undefined &&
		shadow.previousManifest?.rojoInputsHash !== inputs.rojoInputsHash;
	const descriptor = {
		redirects: toPathRedirects(path.resolve(config.rootDir), shadow.coverageRoots),
		rojoProjectPath: path.resolve(inputs.rojoProjectPath),
		spine: toPathRedirects(path.resolve(config.rootDir), shadow.coverageSpine),
		stubMounts: bake?.stubMounts(shadowLayout),
	};
	return buildStagedPlaceAsync({
		cacheDirectory: layout.placeDirectory,
		childProcess,
		fileSystem,
		jestPatches: config.jestPatches,
		packages: [descriptor],
		placeFile: layout.placeFile,
		progress: NOOP_RUN_PROGRESS,
		reuse: {
			forceRebuild: !shadow.isIncremental || shadow.changed || hasBakeChanges || hasRojoDrift,
		},
		timing,
		wrap: false,
	});
}

async function bakeCoveragePlaceAsync(
	options: BakeCoveragePlaceOptions,
): Promise<BakedCoveragePlace> {
	const { inputs, shadow } = options.instrumented;
	const built = await stageCoveragePlaceAsync(options);
	const manifest = coverageBuildManifest(options.instrumented, built.rebuilt);
	writeManifest({
		filePath: inputs.layout.manifestPath,
		fileSystem: inputs.fileSystem,
		manifest,
	});
	return {
		buildId: manifest.buildId,
		coveragePlace: built.artifact,
		files: toBuildManifestFiles(shadow.files),
		manifest,
		placeFile: inputs.layout.placeFile,
		rebuilt: built.rebuilt,
	};
}
