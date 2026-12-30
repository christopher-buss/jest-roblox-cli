/// <reference path="../jest-patches/jest-patches-module.d.ts" />

import * as path from "node:path";
import { isDefined, pickBy } from "remeda";
import JEST_PATCHES from "virtual:jest-patches";

import type { BuildManifestArtifact } from "../../coverage-data/manifest/build-manifest.ts";
import type { CoverageManifest } from "../../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { hashFileAsync } from "../../file-system/hash.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { applyJestPatches, hashJestPatches } from "../jest-patches/jest-patches.ts";
import { relativizeProjectPaths } from "../paths/relativize-paths.ts";
import { demotePinnedMountsAsync, PINNED_MOUNT_PASS_VERSION } from "../pinned/mounts.ts";
import type { PackageSynthesisInput } from "../synthesizer/synthesizer.ts";
import { synthesize } from "../synthesizer/synthesizer.ts";
import {
	computePlaceInputsKeyAsync,
	readPlaceReuseRecord,
	writePlaceReuseRecord,
} from "./place-reuse.ts";
import { buildWithRojoAsync } from "./rojo-builder.ts";
import { poolSharedMounts, SHARED_POOL_PASS_VERSION } from "./shared-pool.ts";

const PINNED_SHADOW_DIR = "pinned-shadow";
const JEST_PATCHES_DIR = "jest-patches";
const STAGING_PASS_VERSIONS = [PINNED_MOUNT_PASS_VERSION, SHARED_POOL_PASS_VERSION];

export interface PlaceReuseOptions {
	cacheFile: string;
	computeInputsKey?: typeof computePlaceInputsKeyAsync | undefined;
	digestCacheFile: string;
	forceRebuild?: boolean | undefined;
	manifests?: Array<CoverageManifest> | undefined;
	shadowRoots?: Array<string> | undefined;
}

export type BuildPlaceOptions = BuildPlaceOptionsBase & PackageSynthesisInput;

interface BuildPlaceOptionsBase {
	childProcess: ChildProcessRunner;
	contentId?: string | undefined;
	fileSystem: FileSystem;
	jestPatches: boolean;
	loadStringEnabled?: boolean | undefined;
	placeFile: string;
	projectFile: string;
	reuse?: PlaceReuseOptions | undefined;
}

interface ReusePlan {
	cacheFile: string;
	inputsKey: string;
}

interface PlaceArtifactOptions {
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	forceRebuild?: boolean | undefined;
	jestPatches: boolean;
	placeFile: string;
	plan: ReusePlan | undefined;
	projectDirectory: string;
	projectFile: string;
	projectJson: string;
}

interface PlaceBuildResult {
	artifact: BuildManifestArtifact;
	rebuilt: boolean;
}

export async function buildPlaceAsync(options: BuildPlaceOptions): Promise<PlaceBuildResult> {
	const { childProcess, contentId, fileSystem, placeFile, reuse } = options;
	const projectJson = synthesize(options);
	const projectFile = resolveProjectFile(fileSystem, options.projectFile);
	const projectDirectory = path.dirname(projectFile);

	const plan = await planReuseAsync({
		fileSystem,
		jestPatchesHash: options.jestPatches ? hashJestPatches(JEST_PATCHES) : undefined,
		projectFile,
		projectJson: relativizeProjectPaths(projectJson, projectDirectory),
		reuse,
		stagingVersions: STAGING_PASS_VERSIONS,
	});
	const artifact = await reuseOrBuildPlaceAsync({
		childProcess,
		fileSystem,
		forceRebuild: reuse?.forceRebuild,
		jestPatches: options.jestPatches,
		placeFile,
		plan,
		projectDirectory,
		projectFile,
		projectJson,
	});
	const { rebuilt: wasRebuilt, ...place } = artifact;
	return { artifact: pickBy({ ...place, contentId }, isDefined), rebuilt: wasRebuilt };
}

function resolveProjectFile(fileSystem: FileSystem, projectFile: string): string {
	const directory = path.dirname(projectFile);
	fileSystem.mkdirSync(directory, { recursive: true });
	return path.join(fileSystem.realpathSync(directory), path.basename(projectFile));
}

function patchJestFiles(options: PlaceArtifactOptions): string {
	const { fileSystem, projectDirectory, projectJson } = options;
	if (!options.jestPatches) {
		return projectJson;
	}

	return applyJestPatches({
		fileSystem,
		patches: JEST_PATCHES,
		projectDirectory,
		projectJson,
		shadowDirectory: path.join(projectDirectory, JEST_PATCHES_DIR),
	});
}

async function stageAndBuildAsync(
	options: PlaceArtifactOptions,
): Promise<BuildManifestArtifact & { rebuilt: boolean }> {
	const { childProcess, fileSystem, placeFile, plan, projectDirectory, projectFile } = options;
	const staged = relativizeProjectPaths(
		await demotePinnedMountsAsync({
			childProcess,
			fileSystem,
			projectDirectory,
			projectJson: poolSharedMounts({
				fileSystem,
				projectDirectory,
				projectJson: patchJestFiles(options),
			}),
			shadowDirectory: path.join(projectDirectory, PINNED_SHADOW_DIR),
		}),
		projectDirectory,
	);
	fileSystem.writeFileSync(projectFile, staged);
	fileSystem.mkdirSync(path.dirname(placeFile), { recursive: true });

	await buildWithRojoAsync({ childProcess, outputPath: placeFile, projectPath: projectFile });
	const hash = await hashFileAsync(placeFile, fileSystem);
	if (plan !== undefined) {
		writePlaceReuseRecord({
			cacheFile: plan.cacheFile,
			fileSystem,
			record: { inputsKey: plan.inputsKey, placeHash: hash },
		});
	}

	return { hash, path: placeFile, rebuilt: true };
}

async function hashPlaceAsync(
	fileSystem: FileSystem,
	placeFile: string,
): Promise<string | undefined> {
	try {
		return await hashFileAsync(placeFile, fileSystem);
	} catch {
		return undefined;
	}
}

async function tryReuseAsync({
	fileSystem,
	placeFile,
	plan,
}: {
	fileSystem: FileSystem;
	placeFile: string;
	plan: ReusePlan;
}): Promise<(BuildManifestArtifact & { rebuilt: boolean }) | undefined> {
	const record = readPlaceReuseRecord(plan.cacheFile, fileSystem);
	if (
		record?.inputsKey !== plan.inputsKey ||
		(await hashPlaceAsync(fileSystem, placeFile)) !== record.placeHash
	) {
		return undefined;
	}

	return { hash: record.placeHash, path: placeFile, rebuilt: false };
}

async function reuseOrBuildPlaceAsync(
	options: PlaceArtifactOptions,
): Promise<BuildManifestArtifact & { rebuilt: boolean }> {
	const { fileSystem, placeFile, plan } = options;
	const reused =
		plan === undefined || options.forceRebuild === true
			? undefined
			: await tryReuseAsync({ fileSystem, placeFile, plan });
	return reused ?? stageAndBuildAsync(options);
}

async function planReuseAsync({
	fileSystem,
	jestPatchesHash,
	projectFile,
	projectJson,
	reuse,
	stagingVersions,
}: {
	fileSystem: FileSystem;
	jestPatchesHash: string | undefined;
	projectFile: string;
	projectJson: string;
	reuse: PlaceReuseOptions | undefined;
	stagingVersions: ReadonlyArray<number>;
}): Promise<ReusePlan | undefined> {
	if (reuse === undefined) {
		return undefined;
	}

	const { computeInputsKey = computePlaceInputsKeyAsync } = reuse;
	const inputsKey = await computeInputsKey({
		digestCacheFile: reuse.digestCacheFile,
		fileSystem,
		jestPatchesHash,
		manifests: reuse.manifests ?? [],
		projectFile,
		projectJson,
		// Stryker disable next-line ArrayDeclaration: names no mount
		shadowRoots: reuse.shadowRoots ?? [],
		stagingVersions,
	});

	return inputsKey === undefined ? undefined : { cacheFile: reuse.cacheFile, inputsKey };
}
