import { randomUUID } from "node:crypto";
import * as path from "node:path";
import process from "node:process";

import type { TypesFileSystem } from "../ports.ts";

/** The folder under a tool's home folder that holds its Luau config types. */
export const TYPEDEFS_FOLDER = "typedefs";

const TYPE_MODULE = "config.luau";

/** Where a tool version's Luau config type module goes, and what it holds. */
export interface TypedefsLocation {
	/** Writes the module. */
	readonly fileSystem: TypesFileSystem;
	/** The user's home folder. */
	readonly homeDirectory: string;
	/** The module source, from `renderLuauConfigTypes`. */
	readonly source: string;
	/** The tool's folder in the home folder, such as `.jest-roblox`. */
	readonly toolFolder: string;
	/** The tool version, which names the module's folder. */
	readonly version: string;
}

/**
 * Writes the module to `<home>/<toolFolder>/typedefs/<version>/config.luau`,
 * through a temp file and a rename so a parallel reader never sees part of it.
 *
 * @param location - The module and where it goes.
 * @returns The folder that holds the module.
 */
export function writeLuauConfigTypes(location: TypedefsLocation): string {
	const { fileSystem, source } = location;
	const directory = typedefsDirectory(location);
	const target = path.join(directory, TYPE_MODULE);
	const temporary = `${target}.tmp.${process.pid}.${randomUUID()}`;
	fileSystem.mkdirSync(directory, { recursive: true });
	fileSystem.writeFileSync(temporary, source);
	fileSystem.renameSync(temporary, target);
	return directory;
}

/**
 * Writes the module unless it is already there.
 *
 * @param location - The module and where it goes.
 * @returns The failure to write it, if any.
 */
export function ensureLuauConfigTypes(location: TypedefsLocation): Error | undefined {
	const directory = typedefsDirectory(location);
	if (location.fileSystem.existsSync(path.join(directory, TYPE_MODULE))) {
		return undefined;
	}

	try {
		writeLuauConfigTypes(location);
		return undefined;
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		return new Error(`Could not write the Luau config types to ${directory}: ${message}`, {
			cause: err,
		});
	}
}

function typedefsDirectory({ homeDirectory, toolFolder, version }: TypedefsLocation): string {
	return path.join(homeDirectory, toolFolder, TYPEDEFS_FOLDER, version);
}
