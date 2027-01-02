import assert from "node:assert/strict";

import type {
	CoverageManifest,
	FileOrigin,
	InstrumentedFileRecord,
	NonInstrumentedFileRecord,
} from "../../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { CopyIgnoreMatcher, RootFiles } from "../../instrument/discover-files.ts";
import { discoverRootFiles } from "../../instrument/discover-files.ts";
import type { FileOriginResolver } from "../../instrument/file-origin.ts";
import type { InstrumentUniverse } from "../../instrument/instrument-universe.ts";
import type { Instrumenter } from "../../instrument/instrumenter.ts";
import { nodeInstrumenter } from "../../instrument/instrumenter.ts";
import type { PosixRoot } from "../../paths/normalize-windows-path.ts";
import { underRoot } from "../../paths/normalize-windows-path.ts";
import {
	NOOP_TIMING_COLLECTOR,
	type TimingCollector,
} from "../../timing/orchestration-collector.ts";
import { computeIncrementalState } from "./incremental.ts";
import { buildInstrumentationSkipFiles } from "./instrumentation-plan.ts";
import type { SyncResult } from "./mirror.ts";
import { syncNonInstrumentedFiles } from "./mirror.ts";
import type { BakeOwnershipMatcher } from "./reconcile.ts";
import { reconcileShadowToSource } from "./reconcile.ts";

export interface PrepareShadowRootOptions {
	fileSystem: FileSystem;
	instrumenter?: Instrumenter | undefined;
	isBakeOwned?: BakeOwnershipMatcher | undefined;
	isCopyIgnored: CopyIgnoreMatcher;
	luauRoot: PosixRoot;
	origins?: FileOriginResolver | undefined;
	previousManifest?: CoverageManifest | undefined;
	shadowDir: string;
	timing?: TimingCollector | undefined;
	universe?: InstrumentUniverse | undefined;
	useIncremental: boolean;
}

export interface ShadowRootResult {
	changed: boolean;
	files: Record<string, InstrumentedFileRecord>;
	nonInstrumentedFiles: Record<string, NonInstrumentedFileRecord>;
}

interface FullCacheOptions {
	excluded: Set<string>;
	fileSystem: FileSystem;
	isBakeOwned: BakeOwnershipMatcher | undefined;
	isCopyIgnored: CopyIgnoreMatcher;
	luauRoot: PosixRoot;
	origins: FileOriginResolver | undefined;
	previousManifest: CoverageManifest;
	shadowDir: string;
	skipFiles: Set<string>;
}

interface FullCachePlan {
	fullCacheResult: ShadowRootResult;
}

interface IncrementalFiles {
	hasChanged: boolean;
	manifest: CoverageManifest;
	skipFiles: Set<string>;
}

interface InstrumentationPlan {
	incrementalFiles: IncrementalFiles | undefined;
}

type IncrementalPlan = FullCachePlan | InstrumentationPlan;

interface InstrumentedFiles {
	allFiles: Record<string, InstrumentedFileRecord>;
	changed: boolean;
}

export function prepareShadowRoot(options: PrepareShadowRootOptions): ShadowRootResult {
	const timing = options.timing ?? NOOP_TIMING_COLLECTOR;

	const rootFiles = splitRootFiles(options);
	const plan = planIncremental(options, rootFiles);
	if ("fullCacheResult" in plan) {
		return plan.fullCacheResult;
	}

	const excluded = rootFiles?.excluded ?? NO_EXCLUSIONS;
	removeExcludedCoverageMaps(options, excluded);
	const { allFiles, changed: hasInstrumented } = instrumentChangedFiles({
		...options,
		excluded,
		incrementalFiles: plan.incrementalFiles,
		timing,
	});
	const mirror = mirrorUntouchedFiles(options, excluded);

	return {
		changed: plan.incrementalFiles?.hasChanged === true || hasInstrumented || mirror.changed,
		files: allFiles,
		nonInstrumentedFiles: mirror.files,
	};
}

function removeExcludedCoverageMaps(
	{ fileSystem, luauRoot, previousManifest }: PrepareShadowRootOptions,
	excluded: Set<string>,
): void {
	for (const relativePath of excluded) {
		const coverageMapPath =
			previousManifest?.files[underRoot(luauRoot, relativePath)]?.coverageMapPath;
		if (coverageMapPath !== undefined && fileSystem.existsSync(coverageMapPath)) {
			fileSystem.rmSync(coverageMapPath);
		}
	}
}

function mirrorUntouchedFiles(
	{
		fileSystem,
		isBakeOwned,
		isCopyIgnored,
		luauRoot,
		previousManifest,
		shadowDir,
		useIncremental,
	}: PrepareShadowRootOptions,
	excluded: Set<string>,
): SyncResult {
	const synced = syncNonInstrumentedFiles({
		excluded,
		fileSystem,
		isCopyIgnored,
		luauRoot,
		previousNonInstrumented: previousManifest?.nonInstrumentedFiles,
		shadowDir,
	});
	const hasReconciled =
		useIncremental &&
		reconcileShadowToSource({ fileSystem, isBakeOwned, isCopyIgnored, luauRoot, shadowDir });
	return { changed: synced.changed || hasReconciled, files: synced.files };
}

function splitRootFiles({
	fileSystem,
	isCopyIgnored,
	luauRoot,
	universe,
}: PrepareShadowRootOptions): RootFiles | undefined {
	return universe === undefined
		? undefined
		: discoverRootFiles(luauRoot, { fileSystem, isCopyIgnored, universe });
}

const NO_EXCLUSIONS = new Set<string>();

function withOrigin(
	{ origin: _previous, ...record }: InstrumentedFileRecord,
	origin: FileOrigin | undefined,
): InstrumentedFileRecord {
	if (origin === undefined) {
		return record;
	}

	const sourceMapPath = origin.kind === "generated" ? origin.sourceMapPath : record.sourceMapPath;
	return { ...record, origin, sourceMapPath };
}

function carryForwardRecords({
	allFiles,
	luauRoot,
	origins,
	previousManifest,
	skipFiles,
}: {
	allFiles: Record<string, InstrumentedFileRecord>;
	luauRoot: PosixRoot;
	origins: FileOriginResolver | undefined;
	previousManifest: CoverageManifest;
	skipFiles: Set<string>;
}): void {
	for (const relativePath of skipFiles) {
		const fileKey = underRoot(luauRoot, relativePath);
		const previous = previousManifest.files[fileKey];
		assert(previous !== undefined, `no previous record for ${fileKey}`);
		Object.assign(allFiles, { [fileKey]: withOrigin(previous, origins?.originOf(fileKey)) });
	}
}

function buildFullCacheResult({
	excluded,
	fileSystem,
	isBakeOwned,
	isCopyIgnored,
	luauRoot,
	origins,
	previousManifest,
	shadowDir,
	skipFiles,
}: FullCacheOptions): ShadowRootResult {
	const allFiles: Record<string, InstrumentedFileRecord> = {};
	carryForwardRecords({ allFiles, luauRoot, origins, previousManifest, skipFiles });

	const syncResult = syncNonInstrumentedFiles({
		excluded,
		fileSystem,
		isCopyIgnored,
		luauRoot,
		previousNonInstrumented: previousManifest.nonInstrumentedFiles,
		shadowDir,
	});
	// Outside the `||` so the cleanup always runs.
	const hasReconciled = reconcileShadowToSource({
		fileSystem,
		isBakeOwned,
		isCopyIgnored,
		luauRoot,
		shadowDir,
	});

	return {
		changed: syncResult.changed || hasReconciled,
		files: allFiles,
		nonInstrumentedFiles: syncResult.files,
	};
}

function planIncremental(
	options: PrepareShadowRootOptions,
	rootFiles: RootFiles | undefined,
): IncrementalPlan {
	const { fileSystem, isCopyIgnored, luauRoot, origins, previousManifest } = options;
	if (previousManifest === undefined || !options.useIncremental) {
		return { incrementalFiles: undefined };
	}

	const state = computeIncrementalState(
		{ fileSystem, isCopyIgnored, luauRoot, origins, previousManifest },
		rootFiles,
	);
	if (!state.allCached) {
		return {
			incrementalFiles: {
				hasChanged: state.changed,
				manifest: previousManifest,
				skipFiles: state.skipFiles,
			},
		};
	}

	return {
		fullCacheResult: buildFullCacheResult({
			...options,
			excluded: rootFiles?.excluded ?? NO_EXCLUSIONS,
			isBakeOwned: options.isBakeOwned,
			origins,
			previousManifest,
			skipFiles: state.skipFiles,
		}),
	};
}

function withOrigins(
	files: Record<string, InstrumentedFileRecord>,
	origins: FileOriginResolver | undefined,
): Record<string, InstrumentedFileRecord> {
	return Object.fromEntries(
		Object.entries(files).map(([key, record]) => {
			return [key, withOrigin(record, origins?.originOf(key))];
		}),
	);
}

function instrumentChangedFiles({
	excluded,
	fileSystem,
	incrementalFiles,
	instrumenter = nodeInstrumenter,
	isCopyIgnored,
	luauRoot,
	origins,
	shadowDir,
	timing,
}: PrepareShadowRootOptions & {
	excluded: Set<string>;
	incrementalFiles: IncrementalFiles | undefined;
	timing: TimingCollector;
}): InstrumentedFiles {
	const skipFiles = incrementalFiles?.skipFiles;
	const unparsed = buildInstrumentationSkipFiles({ excluded, skipFiles });
	const files = instrumenter({
		fileSystem,
		isCopyIgnored,
		luauRoot,
		origins,
		shadowDir,
		skipFiles: unparsed,
		timing,
	});
	const allFiles = withOrigins(files, origins);

	if (incrementalFiles !== undefined) {
		carryForwardRecords({
			allFiles,
			luauRoot,
			origins,
			previousManifest: incrementalFiles.manifest,
			skipFiles: incrementalFiles.skipFiles,
		});
	}

	return { allFiles, changed: Object.keys(files).length > 0 };
}
