import type { ResolvedProjectConfig } from "../config/projects/projects.ts";
import type { PlannedProject } from "../discovery/test-plan.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { TsconfigMappingCache, TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import type { ConfiguredJob } from "./executor-types.ts";
import { buildProjectJob } from "./executor.ts";

export interface PlannedJobInput {
	fileSystem: FileSystem;
	planned: PlannedProject;
	runnerTiming: boolean;
	runtimeInjectionPaths?: Array<string> | undefined;
	tsconfigCache: TsconfigMappingCache;
	tsconfigReader: TsconfigReader;
}

export function buildPlannedJob({
	fileSystem,
	planned,
	runnerTiming,
	runtimeInjectionPaths,
	tsconfigCache,
	tsconfigReader,
}: PlannedJobInput): { job: ConfiguredJob; project: ResolvedProjectConfig } {
	const { project, runtimeFiles } = planned;
	const job = buildProjectJob({
		cache: tsconfigCache,
		fileSystem,
		project: {
			config: planned.config,
			displayColor: project.displayColor,
			displayName: project.displayName,
			runtimeInjectionPaths,
			testFiles: runtimeFiles,
		},
		runnerTiming,
		tsconfigReader,
	});
	return {
		job: {
			...job,
			runtimeTestPaths: planned.runtimeTestPaths,
		},
		project: {
			...project,
			config: { ...project.config, snapshotFormat: job.config.snapshotFormat },
		},
	};
}
