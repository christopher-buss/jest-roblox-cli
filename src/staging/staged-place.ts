import * as path from "node:path";

import type { BuildManifestArtifact } from "../coverage-data/manifest/build-manifest.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import type { RunProgress } from "../progress/run-progress.ts";
import { describePlaceFile } from "../progress/stages.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import { ROJO_BUILD_SPAN } from "../timing/span-names.ts";
import { buildPlaceAsync, type PlaceReuseOptions } from "./place/place-builder.ts";
import type { PackageSynthesisInput } from "./synthesizer/synthesizer.ts";

export type StagedPlaceOptions = PackageSynthesisInput & {
	cacheDirectory: string;
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	jestPatches: boolean;
	placeFile: string;
	progress: RunProgress;
	reuse?: Pick<PlaceReuseOptions, "forceRebuild" | "manifests" | "shadowRoots"> | undefined;
	timing: TimingCollector;
};

export async function buildStagedPlaceAsync({
	cacheDirectory,
	childProcess,
	fileSystem,
	jestPatches,
	placeFile,
	progress,
	reuse,
	timing,
	...synthesis
}: StagedPlaceOptions): Promise<{
	artifact: BuildManifestArtifact;
	elapsedMs: number;
	rebuilt: boolean;
}> {
	const { elapsedMs, value: result } = await timing.profileTimedAsync(
		ROJO_BUILD_SPAN,
		async () => {
			const built = await buildPlaceAsync({
				...synthesis,
				childProcess,
				fileSystem,
				jestPatches,
				loadStringEnabled: true,
				placeFile,
				projectFile: path.join(cacheDirectory, "synthesized.project.json"),
				reuse: {
					...reuse,
					cacheFile: path.join(cacheDirectory, "synthesized.place-cache.json"),
					digestCacheFile: path.join(cacheDirectory, "synthesized.input-digests"),
				},
			});
			// Must run inside the span: the stage line prints when it closes.
			progress.describe("build", describePlaceFile(placeFile, fileSystem));
			return built;
		},
	);
	return { ...result, elapsedMs };
}
