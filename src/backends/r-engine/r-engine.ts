import assert from "node:assert/strict";

import { resolveWorkerLimit, type WorkersConfig } from "../../config/options/workers-option.ts";
import { resolvePlaceFilePath } from "../../config/resolved/resolved-config.ts";
import { exactTestPathPattern } from "../../discovery/narrow-by-files.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import {
	type HostTimings,
	readHostTimings,
	recordHostTimings,
} from "../../host-time/host-timing.ts";
import { NOOP_RUN_PROGRESS } from "../../progress/run-progress.ts";
import { describeProjectCount } from "../../progress/stages.ts";
import type {
	BackendOf,
	BackendResult,
	DispatchBase,
	ProjectJob,
	RawBackendEntry,
} from "../interface.ts";
import { buildBatchRequest, readBatchResults } from "./batch.ts";
import type { RengineLauncher } from "./executable/process.ts";
import { readRengineVersion } from "./executable/version.ts";

export interface RengineBackendOptions {
	countPhysicalCores: () => number;
	fileSystem: FileSystem;
	launcher: RengineLauncher;
	rEnginePath: string;
	workers: Required<WorkersConfig>;
}

interface FileGroup {
	job: ProjectJob;
	projectIndex: number;
}

interface ProjectAllocation extends FileGroup {
	count: number;
	paths: ReadonlyMap<string, string>;
}

interface GroupAllocation {
	durationMs: number;
	testFiles: Array<string>;
	testPaths: Array<string>;
}

export class RengineBackend implements BackendOf<"r-engine", DispatchBase> {
	private readonly countPhysicalCores: () => number;
	private readonly fileSystem: FileSystem;
	private readonly launcher: RengineLauncher;
	private readonly rEnginePath: string;
	private readonly workers: Required<WorkersConfig>;

	public readonly kind = "r-engine";

	constructor({
		countPhysicalCores,
		fileSystem,
		launcher,
		rEnginePath,
		workers,
	}: RengineBackendOptions) {
		this.countPhysicalCores = countPhysicalCores;
		this.fileSystem = fileSystem;
		this.launcher = launcher;
		this.rEnginePath = rEnginePath;
		this.workers = workers;
	}

	public async runTestsAsync({
		jobs,
		progress = NOOP_RUN_PROGRESS,
		runSettings,
	}: DispatchBase): Promise<BackendResult> {
		const { fileSystem, rEnginePath } = this;
		const version = readRengineVersion({
			printed: this.launcher.readVersion(rEnginePath),
			rEnginePath,
		});
		const workers = resolveWorkerLimit({
			cpus: this.countPhysicalCores,
			max: this.workers.max,
		});
		const cache = { cacheKey: this.kind, fileSystem, rootDirectory: runSettings.rootDir };
		const timings = this.workers.isolate ? {} : readHostTimings(cache);
		const groups = planFileGroups({ isolate: this.workers.isolate, jobs, timings, workers });
		const slots = Math.min(workers, groups.length);
		const groupJobs = groups.map(({ job }) => job);
		const start = Date.now();
		const done = progress.begin("tests", describeProjectCount(jobs.length));
		const { input, preparedJobs } = buildBatchRequest({
			jobs: groupJobs,
			placeFile: resolvePlaceFilePath(runSettings),
			workers: slots,
		});
		const output = await this.launcher.runBatchAsync({ input, rEnginePath });
		done();
		const executionMs = Date.now() - start;
		const raws = readBatchResults({ output, preparedJobs, version });
		recordGroupTimings({ cache, jobs: groupJobs, raws });
		const rawResults = matchGroupResults(groups, raws);
		return { rawResults, timing: { executionMs, slots } };
	}
}

function matchGroupResults(
	groups: ReadonlyArray<FileGroup>,
	raws: ReadonlyArray<RawBackendEntry>,
): Array<RawBackendEntry> {
	return raws.map((raw) => {
		const group = groups[raw.jobIndex];
		assert(group !== undefined, "the batch result answers a File Group");
		return {
			...raw,
			fileGroup: { testFileCount: group.job.testFiles.length },
			jobIndex: group.projectIndex,
		};
	});
}

function hostTimingKey({ displayName, pkg }: ProjectJob): string {
	return pkg === undefined ? displayName : `${pkg}:${displayName}`;
}

function recordGroupTimings({
	cache,
	jobs,
	raws,
}: {
	cache: Parameters<typeof readHostTimings>[0];
	jobs: ReadonlyArray<ProjectJob>;
	raws: ReadonlyArray<RawBackendEntry>;
}): void {
	const keyed = jobs.map((job) => ({ displayName: hostTimingKey(job) }));
	recordHostTimings({ ...cache, includeMissingSamples: false, jobs: keyed, raws });
}

function narrowGroup(
	{ job, projectIndex }: FileGroup,
	{ testFiles, testPaths }: Pick<GroupAllocation, "testFiles" | "testPaths">,
): FileGroup {
	return {
		job: {
			...job,
			argv: { ...job.argv, testPathPattern: exactTestPathPattern(testPaths) },
			runtimeTestPaths: testPaths,
			testFiles,
		},
		projectIndex,
	};
}

function leastLoadedGroup(
	groups: ReadonlyArray<GroupAllocation>,
	balanceByTime: boolean,
): GroupAllocation {
	return groups.reduce((least, candidate) => {
		const timeDifference = balanceByTime ? candidate.durationMs - least.durationMs : 0;
		const loadDifference =
			timeDifference || candidate.testPaths.length - least.testPaths.length;
		return loadDifference < 0 ? candidate : least;
	});
}

function assignFiles({
	count,
	paths,
	timings,
}: {
	count: number;
	paths: ProjectAllocation["paths"];
	timings: HostTimings[string];
}): Array<GroupAllocation> {
	const groups = Array.from({ length: count }, (): GroupAllocation => {
		return { durationMs: 0, testFiles: [], testPaths: [] };
	});
	const files = Array.from(paths, ([file, source]) => {
		return { durationMs: timings[file]?.durationMs, file, source };
	});
	files.sort((left, right) => (right.durationMs ?? -1) - (left.durationMs ?? -1));

	for (const { durationMs, file, source } of files) {
		const group = leastLoadedGroup(groups, durationMs !== undefined);
		group.testPaths.push(file);
		group.testFiles.push(source);
		group.durationMs += durationMs ?? 0;
	}

	return groups;
}

function groupProject(
	{ count, job, paths, projectIndex }: ProjectAllocation,
	timings: HostTimings[string],
): Array<FileGroup> {
	if (count < 2) {
		return [{ job, projectIndex }];
	}

	return assignFiles({ count, paths, timings }).map((selection) => {
		return narrowGroup({ job, projectIndex }, selection);
	});
}

function shareGroupSlots(projects: ReadonlyArray<ProjectAllocation>, workers: number): void {
	const total = projects.reduce((sum, { paths }) => sum + paths.size, 0);
	function deficit({ count, paths }: ProjectAllocation): number {
		return paths.size * workers - count * total;
	}

	for (let remaining = workers - projects.length; remaining > 0; remaining -= 1) {
		const [next] = projects
			.filter(({ count, paths }) => count < paths.size)
			.sort((left, right) => deficit(right) - deficit(left));
		if (next === undefined) {
			break;
		}

		next.count += 1;
	}
}

function planFileGroups({
	isolate,
	jobs,
	timings,
	workers,
}: {
	isolate: boolean;
	jobs: ReadonlyArray<ProjectJob>;
	timings: HostTimings;
	workers: number;
}): Array<FileGroup> {
	const projects = jobs.map((job, projectIndex): ProjectAllocation => {
		const paths = new Map(
			job.runtimeTestPaths?.map((file, index) => {
				const source = job.testFiles[index];
				assert(source !== undefined, "each selected DataModel path has a source file");
				return [file, source];
			}),
		);
		return { count: 1, job, paths, projectIndex };
	});
	if (isolate) {
		return projects.flatMap(({ job, paths, projectIndex }) => {
			const group = { job, projectIndex };
			if (paths.size < 2) {
				return [group];
			}

			return Array.from(paths, ([file, source]) => {
				return narrowGroup(group, { testFiles: [source], testPaths: [file] });
			});
		});
	}

	shareGroupSlots(projects, workers);
	return projects.flatMap((project) => {
		return groupProject(project, timings[hostTimingKey(project.job)] ?? {});
	});
}
