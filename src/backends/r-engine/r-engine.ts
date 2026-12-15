import assert from "node:assert/strict";

import { resolvePlaceFilePath } from "../../config/resolved-config.ts";
import { resolveWorkerLimit, type WorkersConfig } from "../../config/workers-option.ts";
import { exactTestPathPattern } from "../../discovery/narrow-by-files.ts";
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
import type { RengineBatchOutput, RengineLauncher } from "./process.ts";
import { readRengineVersion } from "./version.ts";

export interface RengineBackendOptions {
	countPhysicalCores: () => number;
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

export class RengineBackend implements BackendOf<"r-engine", DispatchBase> {
	private readonly countPhysicalCores: () => number;
	private readonly launcher: RengineLauncher;
	private readonly rEnginePath: string;
	private readonly workers: Required<WorkersConfig>;

	public readonly kind = "r-engine";

	constructor({ countPhysicalCores, launcher, rEnginePath, workers }: RengineBackendOptions) {
		this.countPhysicalCores = countPhysicalCores;
		this.launcher = launcher;
		this.rEnginePath = rEnginePath;
		this.workers = workers;
	}

	public async runTestsAsync({
		jobs,
		progress = NOOP_RUN_PROGRESS,
		runSettings,
	}: DispatchBase): Promise<BackendResult> {
		const version = readRengineVersion({
			printed: this.launcher.readVersion(this.rEnginePath),
			rEnginePath: this.rEnginePath,
		});
		const workers = resolveWorkerLimit({
			cpus: this.countPhysicalCores,
			max: this.workers.max,
		});
		const groups = planFileGroups({ isolate: this.workers.isolate, jobs, workers });
		const start = Date.now();
		const done = progress.begin("tests", describeProjectCount(jobs.length));
		const { input, preparedJobs } = buildBatchRequest({
			jobs: groups.map(({ job }) => job),
			placeFile: resolvePlaceFilePath(runSettings),
			workers: Math.min(workers, groups.length),
		});
		const output = await this.launcher.runBatchAsync({ input, rEnginePath: this.rEnginePath });
		done();
		const executionMs = Date.now() - start;
		return {
			rawResults: readGroupResults({ groups, output, preparedJobs, version }),
			timing: { executionMs },
		};
	}
}

function readGroupResults({
	groups,
	output,
	preparedJobs,
	version,
}: {
	groups: ReadonlyArray<FileGroup>;
	output: RengineBatchOutput;
	preparedJobs: ReturnType<typeof buildBatchRequest>["preparedJobs"];
	version: string;
}): Array<RawBackendEntry> {
	const raws = readBatchResults({ output, preparedJobs, version });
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

function groupProject({ count, job, paths, projectIndex }: ProjectAllocation): Array<FileGroup> {
	if (count < 2) {
		return [{ job, projectIndex }];
	}

	const groups = Array.from({ length: count }, () => {
		return {
			testFiles: new Array<string>(),
			testPaths: new Array<string>(),
		};
	});
	let index = 0;
	for (const [file, source] of paths) {
		const group = groups[index % count];
		assert(group !== undefined);
		group.testPaths.push(file);
		group.testFiles.push(source);
		index += 1;
	}

	return groups.map(({ testFiles, testPaths }) => {
		return {
			job: {
				...job,
				argv: { ...job.argv, testPathPattern: exactTestPathPattern(testPaths) },
				runtimeTestPaths: testPaths,
				testFiles,
			},
			projectIndex,
		};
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
	workers,
}: {
	isolate: boolean;
	jobs: ReadonlyArray<ProjectJob>;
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
		for (const project of projects) {
			project.count = project.paths.size;
		}
	} else {
		shareGroupSlots(projects, workers);
	}

	return projects.flatMap(groupProject);
}
