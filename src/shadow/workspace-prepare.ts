import * as crypto from "node:crypto";
import * as path from "node:path";

import type { CoverageSettings } from "../config/resolved/coverage-settings.ts";
import type { BuildManifestArtifact } from "../coverage-data/manifest/build-manifest.ts";
import {
	BUILD_MANIFEST_FILE,
	emitBuildManifest,
	toBuildManifestFiles,
} from "../coverage-data/manifest/build-manifest.ts";
import type { CoverageManifest } from "../coverage-data/manifest/manifest.ts";
import { writeManifest } from "../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { createCopyIgnoreMatcher } from "../instrument/discover-files.ts";
import { resolveConfiguredOrigins } from "../instrument/file-origin.ts";
import {
	createInstrumentUniverse,
	type DeclaredUniverse,
	type InstrumentUniverse,
} from "../instrument/instrument-universe.ts";
import { type Instrumenter, nodeInstrumenter } from "../instrument/instrumenter.ts";
import { normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import { compileGlobs } from "../paths/picomatch-cache.ts";
import { NOOP_TIMING_COLLECTOR, type TimingCollector } from "../timing/orchestration-collector.ts";
import { nodeTsconfigReader, type TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import type { CoverageRoot } from "./roots/coverage-root.ts";
import type { NarrowedMount } from "./roots/narrow-roots.ts";
import type { WorkspacePackageDescriptor } from "./roots/workspace-roots.ts";
import { narrowPackageRoots } from "./roots/workspace-roots.ts";
import { createCoverageManifest, prepareShadowTree, type ShadowTree } from "./tree/tree.ts";

/** One package's instrumented roots and their manifest. */
export interface WorkspacePackageCoverage {
	/** Ignore patterns instrumentation used, for the report. */
	coveragePathIgnorePatterns: Array<string>;
	/** Instrumented roots paired with their shadow directories. */
	coverageRoots: Array<CoverageRoot>;
	/** Spine levels above each root, paired with their shadow copies. */
	coverageSpine: Array<CoverageRoot>;
	/** The package's written Coverage Manifest. */
	manifest: CoverageManifest;
	/** Where `manifest` was written. */
	manifestPath: string;
	/** Package name. */
	pkg: string;
	/** The anchor this package's coverage globs were resolved against. */
	rootDir: string;
}

/** Inputs for instrumenting every workspace package. */
export interface WorkspaceCoverageOptions {
	/** Workspace cache directory the package shadows are written under. */
	cacheDirectory: string;
	/** Where the shadows are built. Defaults to the real filesystem. */
	fileSystem: FileSystem;
	/** What writes the instrumented twins. Defaults to the real one. */
	instrumenter?: Instrumenter | undefined;
	/** Packages to instrument. */
	packages: Array<WorkspaceCoveragePackage>;
	/** Orchestration profiler for the coverage sub-phases. */
	timing?: TimingCollector | undefined;
	/** Reads each package tsconfig for compiled output roots. */
	tsconfigReader?: TsconfigReader;
}

/** One package to instrument, with its resolved coverage settings. */
type WorkspaceCoveragePackage = CoverageSettings & WorkspacePackageDescriptor;

interface PackagePaths {
	manifestPath: string;
	packageShadowRoot: string;
}

interface PreparePackageOptions {
	cacheDirectory: string;
	coveragePackage: WorkspaceCoveragePackage;
	fileSystem: FileSystem;
	instrumenter: Instrumenter;
	timing: TimingCollector;
	tsconfigReader: TsconfigReader;
}

/**
 * Instruments each package into its own shadow and writes its manifest.
 * @param options - Packages, workspace root and collaborators.
 * @returns One entry per package, in input order.
 */
export function prepareWorkspaceCoverage(
	options: WorkspaceCoverageOptions,
): Array<WorkspacePackageCoverage> {
	const {
		cacheDirectory,
		fileSystem,
		instrumenter = nodeInstrumenter,
		packages,
		tsconfigReader = nodeTsconfigReader,
	} = options;
	const timing = options.timing ?? NOOP_TIMING_COLLECTOR;

	return packages.map((coveragePackage) => {
		return prepareForPackage({
			cacheDirectory,
			coveragePackage,
			fileSystem,
			instrumenter,
			timing,
			tsconfigReader,
		});
	});
}

export function emitWorkspaceBuildManifests({
	coveragePlace,
	entries,
	fileSystem,
	rebuilt,
}: {
	coveragePlace: BuildManifestArtifact;
	entries: Array<WorkspacePackageCoverage>;
	fileSystem: FileSystem;
	rebuilt: boolean;
}): void {
	if (!rebuilt) {
		return;
	}

	for (const entry of entries) {
		const generatedAt = new Date();
		entry.manifest.buildId = crypto.randomUUID();
		entry.manifest.generatedAt = generatedAt.toISOString();
		writeManifest({ filePath: entry.manifestPath, fileSystem, manifest: entry.manifest });
		const buildManifestPath = normalizeWindowsPath(
			path.join(path.dirname(entry.manifestPath), BUILD_MANIFEST_FILE),
		);
		emitBuildManifest({
			artifacts: {
				buildId: entry.manifest.buildId,
				coveragePlace,
				files: toBuildManifestFiles(entry.manifest.files),
				generatedAt: entry.manifest.generatedAt,
				projects: [],
			},
			filePath: buildManifestPath,
			fileSystem,
		});
	}
}

function safePackageName(name: string): string {
	return name.replaceAll("/", "-");
}

function resolvePackagePaths(name: string, cacheDirectory: string): PackagePaths {
	const packageShadowRoot = path.join(cacheDirectory, safePackageName(name), "coverage");

	return {
		manifestPath: normalizeWindowsPath(path.join(packageShadowRoot, "coverage-manifest.json")),
		packageShadowRoot,
	};
}

function resolvePackageUniverse(
	coveragePackage: WorkspaceCoveragePackage,
	fileSystem: FileSystem,
): DeclaredUniverse {
	const settings = {
		coverageOwnership: coveragePackage.coverageOwnership,
		ignore: coveragePackage.coveragePathIgnorePatterns,
		include: coveragePackage.collectCoverageFrom,
		rootDir: coveragePackage.rootDir,
	};
	const origins = resolveConfiguredOrigins(settings, fileSystem);
	return { origins, universe: createInstrumentUniverse({ ...settings, origins }, fileSystem) };
}

function narrowPackage(
	coveragePackage: WorkspaceCoveragePackage,
	{
		fileSystem,
		tsconfigReader,
		universe,
	}: {
		fileSystem: FileSystem;
		tsconfigReader: TsconfigReader;
		universe: InstrumentUniverse | undefined;
	},
): Array<NarrowedMount> {
	return narrowPackageRoots({
		descriptor: coveragePackage,
		fileSystem,
		ignore: {
			copyMatcher: createCopyIgnoreMatcher(coveragePackage.coverageCopyIgnorePatterns),
			matcher: compileGlobs(coveragePackage.coveragePathIgnorePatterns, { contains: true }),
		},
		tsconfigReader,
		universe,
	});
}

function workspaceManifest(shadow: ShadowTree): CoverageManifest {
	const manifest =
		shadow.previousManifest ?? createCoverageManifest(shadow, { buildId: crypto.randomUUID() });
	return {
		...createCoverageManifest(shadow, { buildId: manifest.buildId }),
		generatedAt: manifest.generatedAt,
	};
}

function prepareForPackage({
	cacheDirectory,
	coveragePackage,
	fileSystem,
	instrumenter,
	timing,
	tsconfigReader,
}: PreparePackageOptions): WorkspacePackageCoverage {
	const paths = resolvePackagePaths(coveragePackage.name, cacheDirectory);
	const { manifestPath } = paths;
	const { origins, universe } = resolvePackageUniverse(coveragePackage, fileSystem);
	const shadow = prepareShadowTree({
		fileSystem,
		instrumenter,
		manifestLabel: "Workspace coverage manifest",
		manifestPath,
		narrowed: narrowPackage(coveragePackage, { fileSystem, tsconfigReader, universe }),
		origins,
		settings: coveragePackage,
		shadowRoot: paths.packageShadowRoot,
		sourcePrefix: coveragePackage.packageDirectory,
		timing,
		universe,
	});
	const manifest = workspaceManifest(shadow);
	writeManifest({ filePath: manifestPath, fileSystem, manifest });

	return {
		coveragePathIgnorePatterns: coveragePackage.coveragePathIgnorePatterns,
		coverageRoots: shadow.coverageRoots,
		coverageSpine: shadow.coverageSpine,
		manifest,
		manifestPath,
		pkg: coveragePackage.name,
		rootDir: coveragePackage.rootDir,
	};
}
