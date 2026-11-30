import type { Mount } from "@isentinel/rojo-utils";

import * as path from "node:path";

import type { TsconfigMapping } from "../tsconfig/tsconfig-mappings.ts";
import { replacePrefix } from "../tsconfig/tsconfig-mappings.ts";
import { isTsSource, stripTsExtension } from "../utils/extensions.ts";
import {
	dropDriveLetter,
	isAbsolutePath,
	normalizeWindowsPath,
} from "../utils/normalize-windows-path.ts";

const INDEX_STEM = /(^|\/)index(\.[^/]*)?$/;

export type InstancePathResolver = (file: string) => string | undefined;

export interface InstancePathOptions {
	mountBase: string;
	mounts: ReadonlyArray<Mount>;
	rootDirectory: string;
	tsconfigMappings?: ReadonlyArray<TsconfigMapping> | undefined;
}

interface MountPrefix {
	fsPrefix: string;
	instanceName: string;
}

export function toInstanceStem(filePath: string): string {
	const stripped = stripTsExtension(filePath);
	return isTsSource(filePath) ? stripped.replace(INDEX_STEM, "$1init$2") : stripped;
}

export function createInstancePathResolver({
	mountBase,
	mounts,
	rootDirectory,
	tsconfigMappings = [],
}: InstancePathOptions): InstancePathResolver {
	const fileBase = toComparablePath(rootDirectory);
	const mountRoot = toComparablePath(mountBase);
	const prefixes = toMountPrefixes(mounts, mountRoot);
	const mappings = tsconfigMappings.map((mapping) => {
		return {
			outDir: toAbsolute(mapping.outDir, mountRoot),
			rootDir: toAbsolute(mapping.rootDir, mountRoot),
		};
	});

	return function toInstancePath(file): string | undefined {
		const absoluteFile = toAbsolute(file, fileBase);
		const candidates = toOutputCandidates(absoluteFile, mappings);

		for (const { fsPrefix, instanceName } of prefixes) {
			const owned = candidates.find((candidate) => candidate.startsWith(`${fsPrefix}/`));
			if (owned !== undefined) {
				return `${instanceName}/${owned.slice(fsPrefix.length + 1)}`;
			}
		}

		return undefined;
	};
}

function toOutputCandidates(
	absoluteFile: string,
	mappings: ReadonlyArray<TsconfigMapping>,
): Array<string> {
	const stem = toInstanceStem(absoluteFile);
	if (!isTsSource(absoluteFile)) {
		return [stem];
	}

	return [
		...mappings.map((mapping) => {
			return replacePrefix({ filePath: stem, from: mapping.rootDir, to: mapping.outDir });
		}),
		stem,
	];
}

function toComparablePath(filePath: string): string {
	return dropDriveLetter(normalizeWindowsPath(filePath));
}

function toAbsolute(filePath: string, base: string): string {
	const normalized = toComparablePath(filePath);
	return isAbsolutePath(normalized) ? normalized : path.posix.join(base, normalized);
}

function toMountPrefixes(mounts: ReadonlyArray<Mount>, base: string): Array<MountPrefix> {
	return mounts
		.map((mount) => {
			const segments = mount.dataModelPath.split("/");
			return {
				fsPrefix: toAbsolute(mount.fsPath, base),
				// oxlint-disable-next-line typescript/no-non-null-assertion -- split always yields one
				instanceName: segments.at(-1)!,
			};
		})
		.sort((a, b) => b.fsPrefix.length - a.fsPrefix.length);
}
