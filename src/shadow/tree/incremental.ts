import * as path from "node:path";

import type { CoverageManifest, FileOrigin } from "../../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { hashFile } from "../../file-system/hash.ts";
import type { CopyIgnoreMatcher, RootFiles } from "../../instrument/discover-files.ts";
import { discoverRootFiles } from "../../instrument/discover-files.ts";
import type { FileOriginResolver } from "../../instrument/file-origin.ts";
import { shadowHoldsFile } from "../../instrument/shadow-entry.ts";
import type { PosixRoot } from "../../paths/normalize-windows-path.ts";
import { relativeToRoot } from "../../paths/normalize-windows-path.ts";

interface IncrementalState {
	allCached: boolean;
	changed: boolean;
	skipFiles: Set<string>;
}

interface IncrementalStateInputs {
	fileSystem: FileSystem;
	isCopyIgnored: CopyIgnoreMatcher;
	luauRoot: PosixRoot;
	origins?: FileOriginResolver | undefined;
	previousManifest: CoverageManifest;
}

export function computeIncrementalState(
	{ fileSystem, isCopyIgnored, luauRoot, origins, previousManifest }: IncrementalStateInputs,
	rootFiles: RootFiles | undefined,
): IncrementalState {
	const skipFiles = computeSkipFiles({
		excluded: rootFiles?.excluded,
		fileSystem,
		luauRoot,
		origins,
		previousManifest,
	});
	const previousCount = countPreviousFilesForRoot(luauRoot, previousManifest);
	const hasChanged = skipFiles.size !== previousCount;

	if (hasChanged) {
		return { allCached: false, changed: hasChanged, skipFiles };
	}

	const discovered = rootFiles ?? discoverRootFiles(luauRoot, { fileSystem, isCopyIgnored });
	const isFullyCached = discovered.instrumentable.size === previousCount;

	return { allCached: isFullyCached, changed: hasChanged, skipFiles };
}

function instrumentationOf(origin: FileOrigin | undefined): string | undefined {
	return origin?.kind === "generated" ? JSON.stringify(origin) : undefined;
}

function computeSkipFiles({
	excluded,
	fileSystem,
	luauRoot,
	origins,
	previousManifest,
}: {
	excluded: ReadonlySet<string> | undefined;
	fileSystem: FileSystem;
	luauRoot: PosixRoot;
	origins: FileOriginResolver | undefined;
	previousManifest: CoverageManifest;
}): Set<string> {
	const skipFiles = new Set<string>();

	for (const [fileKey, record] of Object.entries(previousManifest.files)) {
		const relativePath = relativeToRoot(luauRoot, fileKey);
		if (relativePath === undefined || excluded?.has(relativePath) === true) {
			continue;
		}

		const sourcePath = path.resolve(record.originalLuauPath);

		if (!fileSystem.existsSync(sourcePath)) {
			continue;
		}

		const currentHash = hashFile(sourcePath, fileSystem);
		if (
			currentHash !== record.sourceHash ||
			instrumentationOf(record.origin) !== instrumentationOf(origins?.originOf(fileKey)) ||
			!shadowHoldsFile(record.instrumentedLuauPath, fileSystem) ||
			!shadowHoldsFile(record.coverageMapPath, fileSystem)
		) {
			continue;
		}

		skipFiles.add(relativePath);
	}

	return skipFiles;
}

function countPreviousFilesForRoot(
	luauRoot: PosixRoot,
	previousManifest: CoverageManifest,
): number {
	let count = 0;
	for (const fileKey of Object.keys(previousManifest.files)) {
		if (relativeToRoot(luauRoot, fileKey) !== undefined) {
			count++;
		}
	}

	return count;
}
