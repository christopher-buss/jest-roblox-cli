import { type } from "arktype";
import { createHash } from "node:crypto";
import * as path from "node:path";

import type { FileSystem } from "../../../file-system/file-system.ts";
import { WORK_DIRECTORY } from "../../../file-system/work-directory.ts";
import { normalizeWindowsPath } from "../../../paths/normalize-windows-path.ts";

export interface UploadCacheTarget {
	placeFilePath: string;
	placeId: number | string;
	universeId: number | string;
}

export interface CacheEntry {
	hash: string;
	versionNumber: number;
}

interface CacheFile {
	entries: Record<string, CacheEntry>;
	version: number;
}

const CACHE_VERSION = 2;

const cacheEntrySchema = type.declare<CacheEntry>().type({
	"+": "delete",
	"hash": "string",
	"versionNumber": "number",
});

const cacheFileInputSchema = type({
	entries: type({ "[string]": "unknown" }),
	version: "2",
});

export function hashPlaceFile(placeFilePath: string, fileSystem: FileSystem): string | undefined {
	try {
		return createHash("sha256").update(fileSystem.readFileSync(placeFilePath)).digest("hex");
	} catch {
		return undefined;
	}
}

export function readCachedVersion({
	fileSystem,
	hash,
	rootDirectory,
	target,
}: {
	readonly fileSystem: FileSystem;
	readonly hash: string;
	readonly rootDirectory: string;
	readonly target: UploadCacheTarget;
}): number | undefined {
	const entry = readCacheFile(fileSystem, rootDirectory).entries[entryKey(target)];
	return entry?.hash === hash ? entry.versionNumber : undefined;
}

export function writeCachedVersion({
	entry: { hash, versionNumber },
	fileSystem,
	rootDirectory,
	target,
}: {
	readonly entry: CacheEntry;
	readonly fileSystem: FileSystem;
	readonly rootDirectory: string;
	readonly target: UploadCacheTarget;
}): void {
	const cache = readCacheFile(fileSystem, rootDirectory);
	cache.entries[entryKey(target)] = { hash, versionNumber };
	try {
		fileSystem.mkdirSync(path.dirname(cachePath(rootDirectory)), { recursive: true });
		fileSystem.writeFileSync(cachePath(rootDirectory), JSON.stringify(cache, undefined, "\t"));
	} catch {
		// A cache that cannot be written costs speed, never correctness.
	}
}

export function invalidateCachedVersion({
	fileSystem,
	rootDirectory,
	target,
}: {
	readonly fileSystem: FileSystem;
	readonly rootDirectory: string;
	readonly target: UploadCacheTarget;
}): boolean {
	const cache = readCacheFile(fileSystem, rootDirectory);
	const key = entryKey(target);
	if (!Object.hasOwn(cache.entries, key)) {
		return true;
	}

	Reflect.deleteProperty(cache.entries, key);
	try {
		fileSystem.writeFileSync(cachePath(rootDirectory), JSON.stringify(cache, undefined, "\t"));
	} catch {
		return false;
	}

	return true;
}

function entryKey({ placeFilePath, placeId, universeId }: UploadCacheTarget): string {
	return `${String(universeId)}/${String(placeId)}/${normalizeWindowsPath(placeFilePath)}`;
}

function cachePath(rootDirectory: string): string {
	return path.join(rootDirectory, WORK_DIRECTORY, "upload-cache.json");
}

function readCacheFile(fileSystem: FileSystem, rootDirectory: string): CacheFile {
	const entries: Record<string, CacheEntry> = {};
	try {
		const parsed = cacheFileInputSchema.assert(
			JSON.parse(fileSystem.readFileSync(cachePath(rootDirectory), "utf8")),
		);

		for (const [key, value] of Object.entries(parsed.entries)) {
			const entry = cacheEntrySchema(value);
			if (!(entry instanceof type.errors)) {
				entries[key] = entry;
			}
		}
	} catch {
		// An unreadable cache is an empty one.
	}

	return { entries, version: CACHE_VERSION };
}
