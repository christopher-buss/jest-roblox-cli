import { memfs } from "memfs";
import type * as nodeFs from "node:fs";
import process from "node:process";

/** The memfs volume behind a memory file system. */
export type MemoryVolume = ReturnType<typeof memfs>["vol"];
/** An in-memory file system and the volume that holds its files. */
export interface MemoryFileSystem {
	/** The supported filesystem operations over the volume. */
	readonly fileSystem: FileSystem;
	/** The volume, for direct reads and writes that bypass the port. */
	readonly volume: MemoryVolume;
}

/** The supported filesystem operations over a memory volume. */
type FileSystem = Pick<
	typeof nodeFs,
	| "appendFileSync"
	| "closeSync"
	| "copyFileSync"
	| "existsSync"
	| "globSync"
	| "lstatSync"
	| "mkdir"
	| "mkdirSync"
	| "mkdtempSync"
	| "openSync"
	| "readdirSync"
	| "readFileSync"
	| "readSync"
	| "realpathSync"
	| "renameSync"
	| "rmdir"
	| "rmdirSync"
	| "rmSync"
	| "stat"
	| "statSync"
	| "symlinkSync"
	| "unlinkSync"
	| "utimes"
	| "utimesSync"
	| "writeFileSync"
	| "writeSync"
> & {
	/** Promise-based operations backed by the same volume. */
	readonly promises: Pick<
		typeof nodeFs.promises,
		"mkdir" | "readdir" | "readFile" | "realpath" | "rm" | "stat" | "utimes" | "writeFile"
	>;
};

type StatSync = MemoryVolume["statSync"];

/**
 * Creates a file system on a fresh in-memory volume.
 *
 * @param seed - Initial file contents, keyed by path.
 * @param cwd - The directory relative seed paths resolve against. Relative
 *   paths passed to the file system later resolve against `process.cwd()`.
 * @returns The file system and its volume.
 */
export function createMemoryFileSystem(
	seed?: Record<string, string>,
	cwd: string = process.cwd(),
): MemoryFileSystem {
	const { fs, vol } = memfs(seed, { cwd, process });
	const fileSystem = Object.assign(fs, {
		statSync: (...parameters: Parameters<StatSync>) => statLikeNode(vol, parameters),
	});
	return { fileSystem, volume: vol };
}

function statLikeNode(
	volume: MemoryVolume,
	[file, options]: Parameters<StatSync>,
): ReturnType<StatSync> {
	if (options?.throwIfNoEntry !== false) {
		return volume.statSync(file, options);
	}

	try {
		return volume.statSync(file, { ...options, throwIfNoEntry: false });
	} catch (err) {
		// https://github.com/nodejs/node/blob/v26.14.0/src/node_file.cc#L1159
		if (err instanceof Error && "code" in err && err.code === "ENOTDIR") {
			return;
		}

		throw err;
	}
}
