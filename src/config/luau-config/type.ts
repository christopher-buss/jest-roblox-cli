import * as path from "node:path";

import source from "../../../luau/types/config.luau";
import { atomicWrite } from "../../utils/atomic-write.ts";
import { errorMessage } from "../../utils/error-message.ts";
import type { FileSystem } from "../../utils/file-system.ts";

export const LUAU_CONFIG_TYPES_FOLDERS = [".jest-roblox", "typedefs"] as const;

const TYPE_MODULE = "config.luau";

interface TypesLocation {
	readonly fileSystem: FileSystem;
	readonly homeDirectory: string;
	readonly version: string;
}

export function writeLuauConfigTypes({
	fileSystem,
	homeDirectory,
	version,
}: TypesLocation): string {
	const directory = path.join(homeDirectory, ...LUAU_CONFIG_TYPES_FOLDERS, version);
	atomicWrite({ contents: source, fileSystem, targetPath: path.join(directory, TYPE_MODULE) });
	return directory;
}

export function ensureLuauConfigTypes(location: TypesLocation): Error | undefined {
	const { homeDirectory, version } = location;
	const directory = path.join(homeDirectory, ...LUAU_CONFIG_TYPES_FOLDERS, version);
	if (location.fileSystem.existsSync(path.join(directory, TYPE_MODULE))) {
		return undefined;
	}

	try {
		writeLuauConfigTypes(location);
		return undefined;
	} catch (err) {
		return new Error(
			`Could not write the Luau Config types to ${directory}: ${errorMessage(err)}`,
			{ cause: err },
		);
	}
}
