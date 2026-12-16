import { type } from "arktype";
import * as path from "node:path";

import type { GapRecord } from "../gaps/gaps.ts";
import { parseJestOutput } from "../jest-output/parser.ts";
import type { TestFileResult } from "../types/jest-result-types.ts";
import { atomicWrite } from "../utils/atomic-write.ts";
import type { FileSystem } from "../utils/file-system.ts";
import { WORK_DIRECTORY } from "../utils/work-directory.ts";

export type HostTimings = Record<string, ProjectTimings>;

/** File and test measurements taken on a backend's host clock. */
export type HostTimeRecord = Pick<GapRecord, "attributed">;

export interface RankedProject<Job> {
	fileOrder: Array<string>;
	index: number;
	job: Job;
}

export interface RankedFile {
	durationMs: number | undefined;
	file: string;
	index: number;
}

interface FileTiming {
	durationMs: number;
	failed: boolean;
}

type ProjectTimings = Record<string, FileTiming>;

interface RanProject {
	entry: { jestOutput: string };
	gaps?: GapRecord | undefined;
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
	"failed": "boolean",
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

export function isFailedFile(file: TestFileResult): boolean {
	return file.numFailingTests > 0 || (file.failureMessage ?? "") !== "";
}

export function recordHostTimings({
	includeMissingSamples,
	jobs,
	raws,
	...cache
}: HostTimingCache & {
	readonly includeMissingSamples: boolean;
	readonly jobs: ReadonlyArray<{ displayName: string }>;
	readonly raws: ReadonlyArray<RanProject | undefined>;
}): void {
	const ran = timingsOfRun({ includeMissingSamples, jobs, raws });
	if (
		!includeMissingSamples &&
		Object.values(ran).every((files) => Object.keys(files).length === 0)
	) {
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

export function rankProjects<Job extends { displayName: string }>(
	jobs: ReadonlyArray<Job>,
	timings: HostTimings,
): Array<RankedProject<Job>> {
	const ranked = jobs.map((job, index) => {
		const files = timings[job.displayName] ?? {};
		const fileOrder = orderByHostTime(Object.keys(files), (file) => files[file]);
		const [lead] = fileOrder;
		return { fileOrder, index, job, lead: lead === undefined ? undefined : files[lead] };
	});
	return orderByHostTime(ranked, ({ lead }) => lead).map(({ fileOrder, index, job }) => {
		return { fileOrder, index, job };
	});
}

export function rankFiles(
	projects: ReadonlyArray<{ displayName: string; files: ReadonlyArray<string>; index: number }>,
	timings: HostTimings,
): Array<RankedFile> {
	const files = projects.flatMap(({ displayName, files: names, index }) => {
		return names.map((file) => {
			return { file, index, timing: timings[displayName]?.[file] };
		});
	});
	return orderByHostTime(files, ({ timing }) => timing).map(({ file, index, timing }) => {
		return { durationMs: timing?.durationMs, file, index };
	});
}

function cachePath({ cacheKey, rootDirectory }: HostTimingCache): string {
	return path.join(rootDirectory, WORK_DIRECTORY, `${cacheKey}-host-timings.json`);
}

function fileTimingsOf(
	{ entry, gaps, hostTime }: RanProject,
	includeMissingSamples: boolean,
): ProjectTimings {
	let files: ReadonlyArray<TestFileResult>;
	try {
		files = parseJestOutput(entry.jestOutput).result.testResults;
	} catch {
		return {};
	}

	const hostMs = new Map<string, number>();
	const attributed = hostTime?.attributed ?? gaps?.attributed ?? [];
	for (const attribution of attributed) {
		if (attribution.position === undefined && attribution.hostMs !== undefined) {
			hostMs.set(attribution.file, attribution.hostMs);
		}
	}

	const timings: ProjectTimings = {};
	for (const file of files) {
		const durationMs = hostMs.get(file.testFilePath);
		if (durationMs !== undefined || includeMissingSamples) {
			timings[file.testFilePath] = {
				durationMs: durationMs ?? 0,
				failed: isFailedFile(file),
			};
		}
	}

	return timings;
}

function timingsOfRun({
	includeMissingSamples,
	jobs,
	raws,
}: {
	includeMissingSamples: boolean;
	jobs: ReadonlyArray<{ displayName: string }>;
	raws: ReadonlyArray<RanProject | undefined>;
}): HostTimings {
	const ran = new Map<string, ProjectTimings>();
	for (const [index, job] of jobs.entries()) {
		const raw = raws[index];
		if (raw === undefined) {
			continue;
		}

		const files = ran.getOrInsert(job.displayName, {});
		Object.assign(files, fileTimingsOf(raw, includeMissingSamples));
	}

	return Object.fromEntries(ran);
}

function missingRank(timing: FileTiming | undefined): number {
	return Number(timing === undefined);
}

function compareTimings(left: FileTiming | undefined, right: FileTiming | undefined): number {
	if (left === undefined || right === undefined) {
		return missingRank(left) - missingRank(right);
	}

	if (left.failed !== right.failed) {
		return Number(right.failed) - Number(left.failed);
	}

	return right.durationMs - left.durationMs;
}

function orderByHostTime<T>(
	items: ReadonlyArray<T>,
	timingOf: (item: T) => FileTiming | undefined,
): Array<T> {
	return items.toSorted((left, right) => compareTimings(timingOf(left), timingOf(right)));
}
