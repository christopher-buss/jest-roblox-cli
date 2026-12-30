import * as nodeFs from "node:fs";

export type { Dirent } from "node:fs";

export type Stats = Pick<nodeFs.Stats, "isDirectory" | "mtimeMs" | "size">;

/** The `node:fs` surface the CLI uses, passed as a parameter. */
export type FileSystem = Pick<
	typeof nodeFs,
	| "appendFileSync"
	| "closeSync"
	| "copyFileSync"
	| "existsSync"
	| "mkdirSync"
	| "mkdtempSync"
	| "openSync"
	| "readdirSync"
	| "readFileSync"
	| "readSync"
	| "realpathSync"
	| "renameSync"
	| "rmdirSync"
	| "rmSync"
	| "statSync"
	| "unlinkSync"
	| "utimesSync"
	| "writeFileSync"
	| "writeSync"
> & {
	/** Promise-based calls the async paths use. */
	readonly promises: Pick<
		typeof nodeFs.promises,
		"mkdir" | "readdir" | "readFile" | "realpath" | "stat" | "writeFile"
	>;
};

export const nodeFileSystem: FileSystem = nodeFs;
