import * as path from "node:path";

import type { WorkspaceRunOptions } from "../../config/resolved/resolved-config.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { RunProgress } from "../../progress/run-progress.ts";
import type { StagedInputs } from "../../run/pipeline/pipeline.ts";
import {
	emitWorkspaceBuildManifests,
	type WorkspacePackageCoverage,
} from "../../shadow/workspace-prepare.ts";
import type { PlaceReuseOptions } from "../../staging/place/place-builder.ts";
import { buildStagedPlaceAsync } from "../../staging/staged-place.ts";
import type { TimingCollector } from "../../timing/orchestration-collector.ts";
import type { PrepareCoverage } from "../coverage/coverage-attach.ts";
import { prepareWorkspaceCoverageMap } from "../coverage/coverage-attach.ts";
import type { LoadedPackage } from "../packages/loader.ts";
import { stageWorkspaceStubs } from "./stub-staging.ts";
import type { WorkspaceTestSelection } from "./test-selection.ts";

const SYNTHESIZED_PLACE_FILE = "synthesized.rbxl";

export interface StagedWorkspacePlace {
	coverageByPackage: Map<string, WorkspacePackageCoverage>;
	coverageMs: number;
	placeFile: string;
	stagingMs: number;
}

export interface StageWorkspacePlaceOptions {
	cacheDirectory: string;
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	loaded: Array<LoadedPackage>;
	prepareCoverage: PrepareCoverage;
	progress: RunProgress;
	runOptions: Pick<WorkspaceRunOptions, "jestPatches">;
	selection: WorkspaceTestSelection;
	timing: TimingCollector;
}

export function synthesizedPlaceFile(cacheDirectory: string): string {
	return path.join(cacheDirectory, SYNTHESIZED_PLACE_FILE);
}

export async function stageWorkspacePlaceAsync(
	options: StageWorkspacePlaceOptions,
): Promise<StagedInputs & StagedWorkspacePlace> {
	const { cacheDirectory, fileSystem, loaded, prepareCoverage, selection, timing } = options;
	const { elapsedMs: coverageMs, value: coverageByPackage } = prepareWorkspaceCoverageMap({
		cacheDirectory,
		contexts: selection.filteredContexts,
		fileSystem,
		loaded,
		pending: selection.pending,
		prepareCoverage,
		timing,
	});
	const { placeFile, stagingMs } = await stageStubsAndBuildAsync({
		...options,
		coverageByPackage,
	});

	return {
		collectsCoverage: coverageByPackage.size > 0,
		coverageByPackage,
		coverageMs,
		placeFile,
		stagingMs,
	};
}

function placeReuseOptions(
	cacheDirectory: string,
	coverage: Array<WorkspacePackageCoverage>,
): Pick<PlaceReuseOptions, "manifests" | "shadowRoots"> {
	return {
		manifests: coverage.map((entry) => entry.manifest),
		// Relative: the reuse hash resolves roots against the project directory.
		shadowRoots: coverage.flatMap((entry) => {
			return [...entry.coverageRoots, ...entry.coverageSpine].map((root) => {
				return path.relative(cacheDirectory, root.shadowDir);
			});
		}),
	};
}

async function stageStubsAndBuildAsync({
	cacheDirectory,
	childProcess,
	coverageByPackage,
	fileSystem,
	progress,
	runOptions,
	selection,
	timing,
}: StageWorkspacePlaceOptions & {
	coverageByPackage: Map<string, WorkspacePackageCoverage>;
}): Promise<{ placeFile: string; stagingMs: number }> {
	const { elapsedMs: stubsMs, value: descriptors } = stageWorkspaceStubs({
		contexts: selection.filteredContexts,
		coverageByPackage,
		fileSystem,
		pending: selection.pending,
		timing,
	});
	const placeFile = synthesizedPlaceFile(cacheDirectory);
	const coverage = [...coverageByPackage.values()];
	const built = await buildStagedPlaceAsync({
		cacheDirectory,
		childProcess,
		fileSystem,
		jestPatches: runOptions.jestPatches,
		packages: descriptors,
		placeFile,
		progress,
		reuse: placeReuseOptions(cacheDirectory, coverage),
		timing,
	});

	// Emit only after the build succeeds, so no manifest names a missing place.
	emitWorkspaceBuildManifests({
		coveragePlace: built.artifact,
		entries: coverage,
		fileSystem,
		rebuilt: built.rebuilt,
	});

	return { placeFile, stagingMs: stubsMs + built.elapsedMs };
}
