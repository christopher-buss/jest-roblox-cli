import { type } from "arktype";
import { createHash } from "node:crypto";
import * as path from "node:path";

import type { CoverageManifest } from "../../coverage-data/manifest/manifest.ts";
import { atomicWrite } from "../../file-system/atomic-write.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";
import { tryComputeRojoInputsHashAsync } from "./rojo-inputs.ts";

export interface PlaceReuseRecord {
	inputsKey: string;
	placeHash: string;
}

const placeReuseSchema = type({ inputsKey: "string", placeHash: "string" });

export interface PlaceInputsKeyOptions {
	digestCacheFile: string;
	fileSystem: FileSystem;
	jestPatchesHash: string | undefined;
	manifests: Array<CoverageManifest>;
	projectFile: string;
	projectJson: string;
	shadowRoots: Array<string>;
	stagingVersions: ReadonlyArray<number>;
}

export async function computePlaceInputsKeyAsync(
	options: PlaceInputsKeyOptions,
): Promise<string | undefined> {
	const rojoHash = await tryComputeRojoInputsHashAsync({
		digestCacheFile: options.digestCacheFile,
		fileSystem: options.fileSystem,
		luauRoots: options.shadowRoots,
		projectJson: options.projectJson,
		rojoProjectPath: options.projectFile,
		rootDirectory: path.dirname(options.projectFile),
	});
	if (rojoHash === undefined) {
		return undefined;
	}

	const digest = createHash("sha256").update(rojoHash);
	digest.update(`s\0${options.stagingVersions.join("\0")}`);
	digest.update(`j\0${options.jestPatchesHash ?? ""}`);
	for (const line of manifestLines(options.manifests)) {
		digest.update(line);
	}

	return digest.digest("hex");
}

export function readPlaceReuseRecord(
	cacheFile: string,
	fileSystem: FileSystem,
): PlaceReuseRecord | undefined {
	let raw: string;
	try {
		raw = fileSystem.readFileSync(cacheFile, "utf-8");
	} catch {
		return undefined;
	}

	try {
		const parsed = placeReuseSchema(JSON.parse(raw));
		return parsed instanceof type.errors ? undefined : parsed;
	} catch {
		return undefined;
	}
}

export function writePlaceReuseRecord({
	cacheFile,
	fileSystem,
	record,
}: {
	cacheFile: string;
	fileSystem: FileSystem;
	record: PlaceReuseRecord;
}): void {
	atomicWrite({ contents: JSON.stringify(record), fileSystem, targetPath: cacheFile });
}

function manifestLines(manifests: Array<CoverageManifest>): Array<string> {
	return manifests
		.flatMap((manifest) => {
			const shadowDirectory = normalizeWindowsPath(manifest.shadowDir);
			return [
				`v\0${String(manifest.instrumenterVersion)}\0${shadowDirectory}`,
				...Object.entries(manifest.files).map(([key, record]) => {
					return `f\0${key}\0${record.sourceHash}\0${JSON.stringify(record.origin ?? null)}`;
				}),
				...Object.entries(manifest.nonInstrumentedFiles).map(([key, record]) => {
					return `n\0${key}\0${record.sourceHash}`;
				}),
			];
		})
		.sort();
}
