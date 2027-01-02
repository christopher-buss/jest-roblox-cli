import { type } from "arktype";
import { loadConfig as loadWithC12 } from "c12";
import * as nodeChildProcess from "node:child_process";
import * as nodeFs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";

import { type ConfigValue, parseConfigValue } from "./config-value.ts";

/** The `node:child_process` surface the loader runs lute through. */
export type ChildProcessRunner = Pick<typeof nodeChildProcess, "execFile">;

/** The `node:fs` surface the loader finds and reads config files through. */
export type FileSystem = Pick<
	typeof nodeFs,
	"existsSync" | "mkdtempSync" | "readFileSync" | "rmSync" | "statSync" | "writeFileSync"
>;

/** The `node:fs` surface the Luau config types are written through. */
export type TypesFileSystem = Pick<
	typeof nodeFs,
	"existsSync" | "mkdirSync" | "renameSync" | "writeFileSync"
>;

/**
 * The process surfaces the loader touches, passed in so tests can fake them.
 */
export interface ConfigPorts {
	/** Runs lute for a Luau config that needs it. */
	childProcess: ChildProcessRunner;
	/** Finds config files, reads Luau configs and writes the lute bootstrap. */
	fileSystem: FileSystem;
	/**
	 * Imports a `.ts`, `.js` or `.json` config file and gives its default
	 * export, refusing a value a config cannot hold.
	 */
	importScript: (file: string) => Promise<ConfigValue>;
	/**
	 * Resolves an `extends` entry that names a package, from the file that
	 * names it; `undefined` when it does not resolve.
	 */
	resolvePackage: (entry: string, from: string) => string | undefined;
	/** The folder the lute bootstrap is written under. */
	temporaryDirectory: string;
}

export type LutePorts = Pick<ConfigPorts, "childProcess" | "fileSystem" | "temporaryDirectory">;

export function nodePorts(): ConfigPorts {
	return {
		childProcess: nodeChildProcess,
		fileSystem: nodeFs,
		importScript: importWithC12Async,
		resolvePackage,
		temporaryDirectory: os.tmpdir(),
	};
}

async function importWithC12Async(file: string): Promise<ConfigValue> {
	const { config } = await loadWithC12({
		configFile: file,
		configFileRequired: true,
		cwd: path.dirname(file),
		dotenv: false,
		extend: false,
		globalRc: false,
		omit$Keys: true,
		packageJson: false,
		rcFile: false,
	});
	const value = parseConfigValue(config);
	if (value instanceof type.errors) {
		throw new Error(`${file} exports a value a config cannot hold: ${value.summary}`);
	}

	return value;
}

function resolvePackage(entry: string, from: string): string | undefined {
	try {
		return createRequire(from).resolve(entry);
	} catch {
		return undefined;
	}
}
