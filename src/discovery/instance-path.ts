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

type MountName = (dataModelPath: string) => string;

export function toInstanceStem(filePath: string): string {
	const stripped = stripTsExtension(filePath);
	return isTsSource(filePath) ? stripped.replace(INDEX_STEM, "$1init$2") : stripped;
}

export function createInstancePathResolver(options: InstancePathOptions): InstancePathResolver {
	return createMountPathResolver(options, (dataModelPath) => {
		// oxlint-disable-next-line typescript/no-non-null-assertion -- split always yields one
		return dataModelPath.split("/").at(-1)!;
	});
}

function createMountPathResolver(
	{ mountBase, mounts, rootDirectory, tsconfigMappings = [] }: InstancePathOptions,
	nameOf: MountName,
): InstancePathResolver {
	const fileBase = toComparablePath(rootDirectory);
	const mountRoot = toComparablePath(mountBase);
	const prefixes = toMountPrefixes({ base: mountRoot, mounts, nameOf });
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
