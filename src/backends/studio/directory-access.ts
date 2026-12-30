import type { ChildProcess } from "node:child_process";
import * as path from "node:path";
import process from "node:process";

import { ConfigError } from "../../config/errors.ts";
import { errorMessage } from "../../errors/error-message.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { isSeaExecutable } from "../../process/sea.ts";

export interface DirectoryAccessOptions {
	readonly childProcess: ChildProcessRunner;
	readonly directory: string;
	readonly execPath?: string | undefined;
	readonly isSingleExecutable?: boolean | undefined;
}

interface DirectoryQuestion {
	readonly args: Array<string>;
	readonly childProcess: ChildProcessRunner;
	readonly execPath: string;
	readonly timeoutMs: number;
}

const DIRECTORY_CHECK_COMMAND = "__check-directory-access";
const DIRECTORY_CHECK_SCRIPT = `try {
	require("node:fs").readdirSync(process.argv[1]);
} catch (error) {
	process.stdout.write(error.code);
}`;
const ACCESS_BUDGET_MS = 30_000;
const REFUSED_CODES = new Set(["EACCES", "EPERM"]);

export async function checkPluginsAccessAsync({
	childProcess,
	directory,
	execPath = process.execPath,
	isSingleExecutable = isSeaExecutable(),
}: DirectoryAccessOptions): Promise<void> {
	const command = isSingleExecutable ? [DIRECTORY_CHECK_COMMAND] : ["-e", DIRECTORY_CHECK_SCRIPT];
	const deadline = performance.now() + ACCESS_BUDGET_MS;

	let current = directory;
	let code: string | undefined;
	do {
		code = await askChildAsync({
			args: [...command, current],
			childProcess,
			execPath,
			timeoutMs: deadline - performance.now(),
		}).catch((err) => {
			throw new Error(
				`Could not check access to the Studio plugins folder ${directory}: ${errorMessage(err)}`,
				{ cause: err },
			);
		});

		const problem = accessProblem(code, directory);
		if (problem !== undefined) {
			throw new ConfigError(problem, accessHint(execPath));
		}

		current = path.posix.dirname(current);
	} while (code === "ENOENT" && current !== path.posix.dirname(current));
}

export function answerDirectoryCheck({
	args: [command, directory],
	fileSystem,
	stdout,
}: {
	readonly args: ReadonlyArray<string>;
	readonly fileSystem: FileSystem;
	readonly stdout: Pick<NodeJS.WriteStream, "write">;
}): boolean {
	if (command !== DIRECTORY_CHECK_COMMAND || directory === undefined) {
		return false;
	}

	try {
		fileSystem.readdirSync(directory);
	} catch (err) {
		if (!(err instanceof Error) || !("code" in err)) {
			throw err;
		}

		stdout.write(String(err.code));
	}

	return true;
}

function accessProblem(code: string | undefined, directory: string): string | undefined {
	if (code === undefined) {
		return `No access to the Studio plugins folder ${directory} after ${ACCESS_BUDGET_MS / 1000} seconds. macOS is probably waiting for a person to permit access.`;
	}

	return REFUSED_CODES.has(code)
		? `Access to the Studio plugins folder ${directory} was refused (${code}). The probable cause is a macOS privacy setting.`
		: undefined;
}

function accessHint(execPath: string): string {
	return (
		"In System Settings > Privacy & Security > Files & Folders, permit access to this folder " +
		`for the app that runs jest-roblox. The binary that needs access is ${execPath}.`
	);
}

function abandon(child: ChildProcess): void {
	child.kill("SIGKILL");
	child.unref();
	child.stdout?.destroy();
	child.stderr?.destroy();
}

async function askChildAsync({
	args,
	childProcess,
	execPath,
	timeoutMs,
}: DirectoryQuestion): Promise<string | undefined> {
	const { promise, reject, resolve } = Promise.withResolvers<string | undefined>();
	const child = childProcess.execFile(
		execPath,
		args,
		{ env: { ...process.env, NODE_OPTIONS: undefined }, windowsHide: true },
		(...[cause, stdout]: [Error | null, string, string]) => {
			if (cause === null) {
				resolve(stdout);
			} else {
				reject(cause);
			}
		},
	);
	const timer = setTimeout(() => {
		abandon(child);
		resolve(undefined);
	}, timeoutMs);
	try {
		return await promise;
	} finally {
		clearTimeout(timer);
	}
}
