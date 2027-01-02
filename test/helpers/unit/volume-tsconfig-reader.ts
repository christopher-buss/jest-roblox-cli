import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";

import type { FileSystem } from "#src/file-system/file-system.ts";
import type { TsconfigReader } from "#src/tsconfig/tsconfig-mappings.ts";

export function readingVolume(fileSystem: FileSystem): TsconfigReader {
	return fromAny((searchPath: string, configName = "tsconfig.json") => {
		const filePath = path.join(path.resolve(searchPath), configName);
		if (!fileSystem.existsSync(filePath)) {
			return null;
		}

		return { config: JSON.parse(fileSystem.readFileSync(filePath, "utf-8")), path: filePath };
	});
}
