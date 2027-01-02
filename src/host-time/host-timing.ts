import { type } from "arktype";
import assert from "node:assert/strict";
import * as path from "node:path";

import { atomicWrite } from "../file-system/atomic-write.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { WORK_DIRECTORY } from "../file-system/work-directory.ts";
import type { GapRecord } from "../gaps/gaps.ts";
import { parseJestOutput } from "../jest-output/parser.ts";
import type { TestFileResult } from "../types/jest-result-types.ts";

export type HostTimings = Record<string, ProjectTimings>;

/** File and test measurements taken on a backend's host clock. */
export type HostTimeRecord = Pick<GapRecord, "attributed">;

interface FileTiming {
	durationMs: number;
}

type ProjectTimings = Record<string, FileTiming>;

interface RanProject {
	entry: { jestOutput: string };
	hostTime?: HostTimeRecord | undefined;
}

interface HostTimingCache {
	readonly cacheKey: string;
	readonly fileSystem: FileSystem;
	readonly rootDirectory: string;
}

const CACHE_VERSION = 1;

const fileTimingSchema = type({
	"+": "delete",
	"durationMs": "number >= 0",
});

const cacheFileSchema = type({
	projects: type({ "[string]": type({ "[string]": "unknown" }) }),
	version: "1",
});

export function readHostTimings(cache: HostTimingCache): HostTimings {
	const timings: HostTimings = {};
	let parsed: typeof cacheFileSchema.infer;
	try {
		parsed = cacheFileSchema.assert(
			JSON.parse(cache.fileSystem.readFileSync(cachePath(cache), "utf8")),
		);
	} catch {
		return timings;
	}

	for (const [project, files] of Object.entries(parsed.projects)) {
		const entries: ProjectTimings = {};
		for (const [file, value] of Object.entries(files)) {
			const entry = fileTimingSchema(value);
			if (!(entry instanceof type.errors)) {
				entries[file] = entry;
			}
		}

		timings[project] = entries;
	}

	return timings;
}

export function recordHostTimings({
	jobs,
	raws,
	...cache
}: HostTimingCache & {
	readonly jobs: ReadonlyArray<{ displayName: string }>;
	readonly raws: ReadonlyArray<RanProject>;
}): void {
	const ran = timingsOfRun({ jobs, raws });
	if (Object.values(ran).every((files) => Object.keys(files).length === 0)) {
		return;
	}

	const projects = readHostTimings(cache);
	for (const [project, files] of Object.entries(ran)) {
		projects[project] = { ...projects[project], ...files };
	}

	try {
		atomicWrite({
			contents: JSON.stringify({ projects, version: CACHE_VERSION }),
			fileSystem: cache.fileSystem,
			targetPath: cachePath(cache),
		});
	} catch {
		// Best effort.
	}
}

function cachePath({ cacheKey, rootDirectory }: HostTimingCache): string {
	return path.join(rootDirectory, WORK_DIRECTORY, `${cacheKey}-host-timings.json`);
}

function fileTimingsOf({ entry, hostTime }: RanProject): ProjectTimings {
	let files: ReadonlyArray<TestFileResult>;
	try {
		files = parseJestOutput(entry.jestOutput).result.testResults;
	} catch {
		return {};
	}

	const hostMs = new Map<string, number>();
	const attributed = hostTime?.attributed ?? [];
	for (const attribution of attributed) {
		if (attribution.position === undefined && attribution.hostMs !== undefined) {
			hostMs.set(attribution.file, attribution.hostMs);
		}
	}

	const timings: ProjectTimings = {};
	for (const file of files) {
		const durationMs = hostMs.get(file.testFilePath);
		if (durationMs !== undefined) {
			timings[file.testFilePath] = { durationMs };
		}
	}

	return timings;
}

function timingsOfRun({
	jobs,
	raws,
}: {
	jobs: ReadonlyArray<{ displayName: string }>;
	raws: ReadonlyArray<RanProject>;
}): HostTimings {
	const ran = new Map<string, ProjectTimings>();
	for (const [index, job] of jobs.entries()) {
		const raw = raws[index];
		assert(raw !== undefined, "each job has a result");
		const files = ran.getOrInsert(job.displayName, {});
		Object.assign(files, fileTimingsOf(raw));
	}

	return Object.fromEntries(ran);
}
