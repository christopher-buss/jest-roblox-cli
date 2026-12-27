import cp from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { type LuteSearch, resolveLute, type RunSync } from "./lute-binary.ts";

const DEFAULT_MAX_BUFFER = 1024 * 1024;
const DEFAULT_TIMEOUT = 30_000;

/** The script invocation and limits applied to the Lute subprocess. */
export interface LuteSpawnOptions {
	/** Arguments to pass after -- separator. */
	args: Array<string>;
	/** Max buffer size in bytes (default: 1MB). */
	maxBuffer?: number;
	/** Path to the Luau script to run. */
	scriptPath: string;
	/** Timeout in ms (default: 30_000). */
	timeout?: number | undefined;
}

/** The Luau source and file base name for a temporary script. */
export interface TemporaryLuauScriptOptions {
	/** Base name for the temp file (without extension). */
	name: string;
	/** Luau source code to write. */
	source: string;
}

/** Finds and runs lute for {@link spawnLute}. */
export interface LuteSpawnHost {
	/** The variables that can name the executable. */
	readonly environment: LuteSearch["environment"];
	/** Runs a program to its end. */
	readonly execute: RunSync;
}

const NODE_HOST = {
	environment: process.env,
	execute: cp.execFileSync,
} satisfies LuteSpawnHost;

/**
 * Spawn lute to run a Luau script and return its stdout.
 *
 * @param options - Spawn configuration.
 * @param host - Finds and runs lute; defaults to this machine's.
 * @returns The stdout output from lute.
 */
export function spawnLute(
	{
		args,
		maxBuffer = DEFAULT_MAX_BUFFER,
		scriptPath,
		timeout = DEFAULT_TIMEOUT,
	}: LuteSpawnOptions,
	{ environment, execute }: LuteSpawnHost = NODE_HOST,
): string {
	const lute = resolveLute({ environment, purpose: "This Luau script" }, execute);
	return execute(lute, ["run", scriptPath, "--", ...args], {
		encoding: "utf-8",
		maxBuffer,
		timeout,
		windowsHide: true,
	});
}

/**
 * Write a Luau script string to a temp file and return its path.
 *
 * @param options - The script source and file base name.
 * @param fileSystem - Adapter for directory creation and script writes.
 * @returns Absolute path to the written .luau file.
 */
export function writeTemporaryLuauScript(
	{ name, source }: TemporaryLuauScriptOptions,
	fileSystem: Pick<typeof fs, "mkdirSync" | "writeFileSync"> = fs,
): string {
	const directory = path.join(os.tmpdir(), "luau-ast");
	fileSystem.mkdirSync(directory, { recursive: true });

	const scriptPath = path.join(directory, `${name}.${process.pid}.luau`);
	fileSystem.writeFileSync(scriptPath, source);

	return scriptPath;
}
