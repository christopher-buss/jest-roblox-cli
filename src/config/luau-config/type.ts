import {
	ensureLuauConfigTypes as ensureTypes,
	TYPEDEFS_FOLDER,
	writeLuauConfigTypes as writeTypes,
} from "@isentinel/config-loader";

import source from "../../../luau/types/config.luau";
import type { FileSystem } from "../../file-system/file-system.ts";

const TOOL_FOLDER = ".jest-roblox";

export const LUAU_CONFIG_TYPES_FOLDERS: ReadonlyArray<string> = [TOOL_FOLDER, TYPEDEFS_FOLDER];

interface TypesLocation {
	readonly fileSystem: FileSystem;
	readonly homeDirectory: string;
	readonly version: string;
}

export function writeLuauConfigTypes(location: TypesLocation): string {
	return writeTypes({ ...location, source, toolFolder: TOOL_FOLDER });
}

export function ensureLuauConfigTypes(location: TypesLocation): Error | undefined {
	return ensureTypes({ ...location, source, toolFolder: TOOL_FOLDER });
}
