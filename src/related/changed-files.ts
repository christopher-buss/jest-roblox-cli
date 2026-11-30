import { type } from "arktype";
import type { ExecFileSyncOptionsWithStringEncoding } from "node:child_process";
import * as path from "node:path";

import { normalizeWindowsPath } from "../utils/normalize-windows-path.ts";

export interface ChangedFilesOptions {
	childProcess: { execFileSync: GitRunner };
	cwd: string;
	since: string;
}

type GitRunner = (
	file: string,
	args: ReadonlyArray<string>,
	options: ExecFileSyncOptionsWithStringEncoding,
) => string;

export const UNCOMMITTED_REF = "HEAD";

const gitFailureSchema = type({ stderr: "string" });

export function readChangedFiles({ childProcess, cwd, since }: ChangedFilesOptions): Array<string> {
	function git(directory: string, args: Array<string>): string {
		return childProcess.execFileSync("git", args, {
			cwd: directory,
			encoding: "utf-8",
			stdio: "pipe",
			windowsHide: true,
		});
	}

	const root = findGitRoot(() => git(cwd, ["rev-parse", "--show-toplevel"]));
	const commands = [
		// The file set vitest's `--changed` reads.
		...(since === UNCOMMITTED_REF
			? []
			: [["diff", "--name-only", "--no-renames", "-z", `${since}...HEAD`]]),
		["diff", "--cached", "--name-only", "--no-renames", "-z"],
		["ls-files", "-z", "--others", "--modified", "--exclude-standard"],
	];
	const files = commands.flatMap((args) => {
		try {
			return git(root, args).split("\0");
		} catch (err) {
			const failure = gitFailureSchema(err);
			const detail = failure instanceof type.errors ? String(err) : failure.stderr.trim();
			throw new Error(`Command \`git ${args.join(" ")}\` failed:\n${detail}`, { cause: err });
		}
	});
	const changed = files.filter((file) => file !== "");
	return [...new Set(changed.map((file) => normalizeWindowsPath(path.resolve(root, file))))];
}

function findGitRoot(readRoot: () => string): string {
	try {
		return readRoot().trim();
	} catch (err) {
		throw new Error("Could not find Git root. Have you initialized git with `git init`?", {
			cause: err,
		});
	}
}
