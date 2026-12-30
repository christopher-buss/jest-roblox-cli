import type { Backend, DispatchKnobs } from "../backends/dispatch-request.ts";
import type { RunSettings } from "../backends/interface.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { RunProgress } from "../progress/run-progress.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import type { TsconfigMappingCache, TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import type { ConfiguredJob } from "./executor-types.ts";
import type { ExecuteJobs, RunProjectsResult } from "./executor.ts";

export interface DispatchJobsInput {
	backend: Backend;
	dispatch: DispatchKnobs;
	fileSystem: FileSystem;
	jobs: Array<ConfiguredJob>;
	progress: RunProgress;
	runProjects: ExecuteJobs;
	runSettings: RunSettings;
	timing: TimingCollector;
	tsconfigCache: TsconfigMappingCache;
	tsconfigReader: TsconfigReader;
}

export async function dispatchJobsAsync({
	dispatch,
	runProjects,
	timing,
	...input
}: DispatchJobsInput): Promise<Pick<RunProjectsResult, "results">> {
	return timing.profileAsync("runProjects", async () => {
		const { results } = await runProjects({
			...input,
			...dispatch,
			startTime: Date.now(),
			timing,
		});
		return { results };
	});
}
