import { pickCoverageSettings } from "../config/coverage-settings.ts";
import type { ResolvedProjectConfig } from "../config/projects/projects.ts";
import type { ResolvedConfig } from "../config/resolved-config.ts";
import type { ShadowBake } from "../shadow/spine.ts";
import { createStubBake } from "../shadow/stub-shadow-sync.ts";
import type { FileSystem } from "../utils/file-system.ts";

interface ProjectCoverageInput {
	cacheRoot: string;
	fileSystem: FileSystem;
	projects: Array<ResolvedProjectConfig>;
	rootConfig: ResolvedConfig;
}

interface ProjectCoveragePlan {
	bake: ShadowBake;
	coverageInclude: Array<string> | undefined;
}

export function buildProjectCoveragePlan(input: ProjectCoverageInput): ProjectCoveragePlan {
	return {
		bake: createStubBake(input),
		coverageInclude: pickCoverageSettings(input.rootConfig).collectCoverageFrom,
	};
}
