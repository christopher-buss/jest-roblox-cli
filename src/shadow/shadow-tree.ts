import * as path from "node:path";
import process from "node:process";

import type { CoverageSettings } from "../config/coverage-settings.ts";
import { loadPriorManifest } from "../coverage-data/manifest/load.ts";
import type {
	CoverageManifest,
	InstrumentedFileRecord,
	NonInstrumentedFileRecord,
} from "../coverage-data/manifest/manifest.ts";
import { MANIFEST_VERSION } from "../coverage-data/manifest/manifest.ts";
import type { CopyIgnoreMatcher } from "../instrument/discover-files.ts";
import { createCopyIgnoreMatcher, hashCopyIgnorePatterns } from "../instrument/discover-files.ts";
import type { FileOriginResolver } from "../instrument/file-origin.ts";
import type { InstrumentUniverse } from "../instrument/instrument-universe.ts";
import type { Instrumenter } from "../instrument/instrumenter.ts";
import { INSTRUMENTER_VERSION } from "../instrument/instrumenter.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import type { FileSystem } from "../utils/file-system.ts";
import type { PosixRoot } from "../utils/normalize-windows-path.ts";
import { normalizeWindowsPath, toPosixRoot } from "../utils/normalize-windows-path.ts";
import type { CoverageRoot } from "./coverage-root.ts";
import type { NarrowedMount } from "./narrow-roots.ts";
import type { BakeOwnershipMatcher } from "./shadow-reconcile.ts";
import { prepareShadowRoot } from "./shadow-root.ts";
import { prepareSpine } from "./spine.ts";

export interface ShadowTreeInputs {
	fileSystem: FileSystem;
	instrumenter: Instrumenter;
	isBakeOwned?: BakeOwnershipMatcher | undefined;
	manifestLabel: string;
	manifestPath: string;
	narrowed: Array<NarrowedMount>;
	origins?: FileOriginResolver | undefined;
	settings: Pick<CoverageSettings, "coverageCache" | "coverageCopyIgnorePatterns">;
	shadowRoot: string;
	sourcePrefix: string;
	timing?: TimingCollector | undefined;
	universe: InstrumentUniverse | undefined;
}

export interface ShadowTree {
	changed: boolean;
	copyIgnoreHash: string;
	coverageRoots: Array<CoverageRoot>;
	coverageSpine: Array<CoverageRoot>;
	files: Record<string, InstrumentedFileRecord>;
	isIncremental: boolean;
	luauRoots: Array<PosixRoot>;
	nonInstrumentedFiles: Record<string, NonInstrumentedFileRecord>;
	previousManifest: CoverageManifest | undefined;
	shadowRoot: string;
	universe: InstrumentUniverse | undefined;
}

export interface ManifestBuildFields {
	buildId: string;
	placeFilePath?: string | undefined;
	rojoInputsHash?: string | undefined;
}

export function prepareShadowTree(inputs: ShadowTreeInputs): ShadowTree {
	const { fileSystem, narrowed, settings, shadowRoot, sourcePrefix } = inputs;
	const toSourcePath = sourceResolver(sourcePrefix);
	const copyIgnoreHash = hashCopyIgnorePatterns(settings.coverageCopyIgnorePatterns);
	const isCopyIgnored = createCopyIgnoreMatcher(settings.coverageCopyIgnorePatterns);
	const luauRoots = narrowed.flatMap((entry) => entry.roots);
	const reuse = decideReuse(inputs, { copyIgnoreHash, luauRoots });

	const spine = prepareSpine({
		fileSystem,
		isBakeOwned: inputs.isBakeOwned,
		isCopyIgnored,
		narrowed,
		previousNonInstrumented: reuse.previousManifest?.nonInstrumentedFiles,
		shadowRoot,
		toSourcePath,
	});
	const tree = instrumentRoots(inputs, { ...reuse, isCopyIgnored, luauRoots, toSourcePath });
	warnMapFallback(tree.files, inputs);

	return {
		...tree,
		...reuse,
		changed: spine.changed || tree.changed,
		copyIgnoreHash,
		coverageSpine: spine.directories,
		luauRoots,
		nonInstrumentedFiles: { ...spine.files, ...tree.nonInstrumentedFiles },
		shadowRoot,
		universe: inputs.universe,
	};
}

export function createCoverageManifest(
	tree: ShadowTree,
	{ buildId, placeFilePath, rojoInputsHash }: ManifestBuildFields,
): CoverageManifest {
	const generatedAt = new Date();
	return {
		buildId,
		copyIgnoreHash: tree.copyIgnoreHash,
		coverageUniverseHash: tree.universe?.digest,
		files: tree.files,
		generatedAt: generatedAt.toISOString(),
		instrumenterVersion: INSTRUMENTER_VERSION,
		luauRoots: tree.luauRoots,
		nonInstrumentedFiles: tree.nonInstrumentedFiles,
		...(placeFilePath === undefined ? {} : { placeFilePath }),
		rojoInputsHash,
		shadowDir: normalizeWindowsPath(tree.shadowRoot),
		version: MANIFEST_VERSION,
	};
}

function warnMapFallback(
	files: Record<string, InstrumentedFileRecord>,
	{ fileSystem, origins }: Pick<ShadowTreeInputs, "fileSystem" | "origins">,
): void {
	if (origins === undefined) {
		return;
	}

	const fallback = Object.entries(files)
		.filter(([, record]) => {
			return (
				record.origin === undefined &&
				fileSystem.existsSync(path.resolve(record.sourceMapPath))
			);
		})
		.map(([key]) => `  ${origins.relativePath(key)}\n`)
		.toSorted();
	if (fallback.length > 0) {
		process.stderr.write(
			`Warning: coverageOwnership is incomplete; ${String(fallback.length)} file(s) it does not list are reported through the source map beside them:\n${fallback.join("")}`,
		);
	}
}

function sourceResolver(sourcePrefix: string): (relativePath: string) => string {
	return (relativePath) => normalizeWindowsPath(path.join(sourcePrefix, relativePath));
}

function hasDroppedLuauRoot(previous: Array<string>, current: Array<string>): boolean {
	const currentSet = new Set(current.map(normalizeWindowsPath));
	return previous.some((root) => !currentSet.has(normalizeWindowsPath(root)));
}

function canReuseCoverageManifest(
	previousManifest: CoverageManifest | undefined,
	{
		copyIgnoreHash,
		coverageCache,
		universe,
	}: { copyIgnoreHash: string; coverageCache: boolean; universe: InstrumentUniverse | undefined },
): previousManifest is CoverageManifest {
	return (
		coverageCache &&
		previousManifest?.instrumenterVersion === INSTRUMENTER_VERSION &&
		previousManifest.copyIgnoreHash === copyIgnoreHash &&
		previousManifest.coverageUniverseHash === universe?.digest
	);
}

function decideReuse(
	{ fileSystem, manifestLabel, manifestPath, settings, shadowRoot, universe }: ShadowTreeInputs,
	{ copyIgnoreHash, luauRoots }: { copyIgnoreHash: string; luauRoots: Array<PosixRoot> },
): Pick<ShadowTree, "isIncremental" | "previousManifest"> {
	const previousManifest = loadPriorManifest({ fileSystem, label: manifestLabel, manifestPath });
	// A dropped root is invisible to the per-root reconcile, so its shadow
	// subtree would survive a reuse.
	const isIncremental =
		canReuseCoverageManifest(previousManifest, {
			copyIgnoreHash,
			coverageCache: settings.coverageCache,
			universe,
		}) && !hasDroppedLuauRoot(previousManifest.luauRoots, luauRoots);

	if (!isIncremental && fileSystem.existsSync(shadowRoot)) {
		fileSystem.rmSync(shadowRoot, { recursive: true });
	}

	return { isIncremental, previousManifest };
}

function instrumentRoots(
	{
		fileSystem,
		instrumenter,
		isBakeOwned,
		origins,
		shadowRoot,
		timing,
		universe,
	}: ShadowTreeInputs,
	{
		isCopyIgnored,
		isIncremental,
		luauRoots,
		previousManifest,
		toSourcePath,
	}: {
		isCopyIgnored: CopyIgnoreMatcher;
		isIncremental: boolean;
		luauRoots: Array<PosixRoot>;
		previousManifest: CoverageManifest | undefined;
		toSourcePath: (relativePath: string) => string;
	},
): Pick<ShadowTree, "changed" | "coverageRoots" | "files" | "nonInstrumentedFiles"> {
	const files: Record<string, InstrumentedFileRecord> = {};
	const nonInstrumentedFiles: Record<string, NonInstrumentedFileRecord> = {};
	const coverageRoots: Array<CoverageRoot> = [];
	let hasChanges = false;

	for (const luauRoot of luauRoots) {
		const shadowDirectory = normalizeWindowsPath(path.join(shadowRoot, luauRoot));
		const result = prepareShadowRoot({
			fileSystem,
			instrumenter,
			isBakeOwned,
			isCopyIgnored,
			luauRoot: toPosixRoot(toSourcePath(luauRoot)),
			origins,
			previousManifest,
			shadowDir: shadowDirectory,
			timing,
			universe,
			useIncremental: isIncremental,
		});
		hasChanges ||= result.changed;
		Object.assign(files, result.files);
		Object.assign(nonInstrumentedFiles, result.nonInstrumentedFiles);
		coverageRoots.push({
			luauRoot,
			shadowDir: normalizeWindowsPath(path.resolve(shadowDirectory)),
		});
	}

	return { changed: hasChanges, coverageRoots, files, nonInstrumentedFiles };
}
