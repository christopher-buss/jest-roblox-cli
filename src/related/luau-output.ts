import * as path from "node:path";

import { toInstanceStem } from "../discovery/instance-path.ts";
import type { TsconfigReader } from "../tsconfig/tsconfig-mappings.ts";
import {
	createTsconfigMappingCache,
	replacePrefix,
	resolveAllTsconfigMappings,
} from "../tsconfig/tsconfig-mappings.ts";
import type { FileSystem } from "../utils/file-system.ts";
import { normalizeWindowsPath } from "../utils/normalize-windows-path.ts";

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

		const stem = toInstanceStem(
			normalizeWindowsPath(path.relative(packageDirectory, sourceFile)),
		);
		const mappings = resolveAllTsconfigMappings({
			cache,
			fileSystem,
			projectRoot: packageDirectory,
			tsconfigReader,
		});
		const outputs = mappings
			.map((mapping) => {
				return replacePrefix({ filePath: stem, from: mapping.rootDir, to: mapping.outDir });
			})
			.filter((output) => output !== stem)
			.flatMap((output) => {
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
