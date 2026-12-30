import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import type { TsconfigReader } from "../../tsconfig/tsconfig-mappings.ts";
import {
	createTsconfigMappingCache,
	resolveAllTsconfigMappings,
	toOutputStems,
} from "../../tsconfig/tsconfig-mappings.ts";

export interface LuauOutputResolverOptions {
	fileSystem: FileSystem;
	tsconfigReader: TsconfigReader;
}

export type LuauOutputResolver = (sourceFile: string) => string | undefined;

const LUAU_EXTENSIONS = [".luau", ".lua"];
const TSCONFIG = "tsconfig.json";

export function createLuauOutputResolver({
	fileSystem,
	tsconfigReader,
}: LuauOutputResolverOptions): LuauOutputResolver {
	const cache = createTsconfigMappingCache();
	return (sourceFile) => {
		const packageDirectory = findPackageDirectory(fileSystem, path.dirname(sourceFile));
		if (packageDirectory === undefined) {
			return;
		}

		const mappings = resolveAllTsconfigMappings({
			cache,
			fileSystem,
			projectRoot: packageDirectory,
			tsconfigReader,
		});
		const outputs = toOutputStems({
			mappings,
			projectRoot: packageDirectory,
			sourceFile,
		}).flatMap((output) => {
			return LUAU_EXTENSIONS.map((extension) => {
				return path.join(packageDirectory, output + extension);
			});
		});
		return outputs.find((output) => fileSystem.existsSync(output));
	};
}

function findPackageDirectory(fileSystem: FileSystem, start: string): string | undefined {
	for (let directory = start; ; directory = path.dirname(directory)) {
		if (fileSystem.existsSync(path.join(directory, TSCONFIG))) {
			return directory;
		}

		if (path.dirname(directory) === directory) {
			return undefined;
		}
	}
}
