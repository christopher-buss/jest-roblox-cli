import type { Backend } from "../../backends/dispatch-request.ts";
import { BACKEND_CAPABILITIES } from "../../backends/selection/capabilities.ts";
import { requireRojoProject } from "../../config/projects/rojo-project.ts";
import { resolvePlaceFilePath } from "../../config/resolved/resolved-config.ts";
import { buildStagedPlaceAsync } from "../../staging/staged-place.ts";
import { collectStubMounts } from "../../staging/stubs/stubs.ts";
import type { RunDiscovery } from "./run-plan.ts";
import type { StagedRun } from "./staging.ts";

interface PlaceBuildOutcome {
	elapsedMs: number;
}

export async function buildPlaceForBackendAsync({
	backend,
	discovery,
	staged,
}: {
	backend: Backend;
	discovery: RunDiscovery;
	staged: StagedRun;
}): Promise<PlaceBuildOutcome> {
	const { fileSystem, progress, projects, rootConfig, seams, timing } = discovery;
	if (rootConfig.collectCoverage || !BACKEND_CAPABILITIES[backend.kind].opensPlaceFile) {
		return { elapsedMs: 0 };
	}

	const { elapsedMs } = await buildStagedPlaceAsync({
		cacheDirectory: staged.cacheRoot,
		childProcess: seams.childProcess,
		fileSystem,
		jestPatches: rootConfig.jestPatches,
		packages: [
			{
				rojoProjectPath: requireRojoProject(rootConfig),
				stubMounts: collectStubMounts({ cacheRoot: staged.cacheRoot, projects }),
			},
		],
		placeFile: resolvePlaceFilePath(rootConfig),
		progress,
		timing,
		wrap: false,
	});
	return { elapsedMs };
}
