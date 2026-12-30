import type { ResolvedProjectConfig } from "../../config/projects/projects.ts";
import { pickCoverageSettings } from "../../config/resolved/coverage-settings.ts";
import type { ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ShadowBake } from "../../shadow/spine.ts";
import { createStubBake } from "../../shadow/stub-shadow-sync.ts";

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
