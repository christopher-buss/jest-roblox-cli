import type { ResolvedConfig } from "../config/resolved-config.ts";
import type { TsconfigMappingCache, TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import { isLuauProject, resolveAllTsconfigMappings } from "../tsconfig/tsconfig-mappings.ts";
import type { FileSystem } from "../utils/file-system.ts";

export interface SnapshotFormatRequest extends TsconfigLookup {
	readonly config: ResolvedConfig;
	readonly testFiles: ReadonlyArray<string>;
}

interface TsconfigLookup {
	cache: TsconfigMappingCache;
	fileSystem: FileSystem;
	tsconfigReader: TsconfigReader;
}

export function resolveSnapshotFormat({
	cache,
	config,
	fileSystem,
	testFiles,
	tsconfigReader,
}: SnapshotFormatRequest): ResolvedConfig {
	if (config.snapshotFormat?.printBasicPrototype !== undefined) {
		return config;
	}

	const mappings = resolveAllTsconfigMappings({
		cache,
		fileSystem,
		projectRoot: config.rootDir,
		tsconfigReader,
	});
	return {
		...config,
		snapshotFormat: {
			...config.snapshotFormat,
			printBasicPrototype: isLuauProject(testFiles, mappings),
		},
	};
}
