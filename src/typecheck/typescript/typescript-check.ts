import * as path from "node:path";

import { ConfigError } from "../../config/errors.ts";
import { isAbsolutePath, normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";
import type { CheckerSpawnOptions } from "../runner.ts";
import type { CheckerResult } from "../spawn-checker.ts";
import type { RawErrorsMap } from "../typecheck-types.ts";
import { parseTscOutput } from "./parse.ts";
import { DEFAULT_TSCONFIG, listProgramAsync, spawnTsgoAsync, walkCheckedProjects } from "./tsgo.ts";

const LINE_SPLIT = /\r?\n/;

const OMITTED_FILES_HINT =
	'Add them to "include" in the tsconfig, or set test.typecheck.tsconfig to one that has them.';

interface ProgramSearch {
	stoppedFiles: Set<string>;
	unlistedFiles: Set<string>;
}

export async function checkTypeScriptAsync(options: CheckerSpawnOptions): Promise<RawErrorsMap> {
	const { tsconfig = DEFAULT_TSCONFIG } = options;
	const result = await spawnTsgoAsync(options);
	const diagnostics = parseTscOutput(result.output, tsconfig);
	if (result.exitCode !== 0 && diagnostics.size === 0) {
		throw silentFailure(result, tsconfig);
	}

	const errors = [...diagnostics.values()].flat();
	return errors.some((error) => error.stopsCheck === true)
		? diagnostics
		: confirmCheckAsync(options, diagnostics);
}

function silentFailure({ exitCode, output, stderr }: CheckerResult, tsconfig: string): Error {
	const summary = `The TypeScript checker exited with code ${String(exitCode)} and no diagnostic for ${tsconfig}.`;
	const printed = new Set([output.trim(), stderr.trim()].filter((text) => text !== ""));
	return new Error([summary, ...printed].join("\n"));
}

function omittedFilesError(
	{ rootDir, tsconfig = DEFAULT_TSCONFIG }: CheckerSpawnOptions,
	omittedFiles: Array<string>,
): ConfigError {
	const names = omittedFiles.map((file) => normalizeWindowsPath(path.relative(rootDir, file)));
	const summary = `${tsconfig} does not include these Type Test files, so they were not checked:`;
	return new ConfigError([summary, ...names].join("\n  "), OMITTED_FILES_HINT);
}

function toFileKey(rootDirectory: string, filePath: string): string {
	return normalizeWindowsPath(path.resolve(rootDirectory, filePath));
}

async function searchProjectsAsync(
	options: CheckerSpawnOptions,
	wantedFiles: ReadonlySet<string>,
): Promise<ProgramSearch> {
	const { rootDir, tsconfig = DEFAULT_TSCONFIG } = options;
	const stoppedFiles = new Set<string>();
	const unlistedFiles = new Set(wantedFiles);
	if (unlistedFiles.size === 0) {
		return { stoppedFiles, unlistedFiles };
	}

	for (const project of walkCheckedProjects(options)) {
		const result = await listProgramAsync(options, project);
		const listedFiles = result.output
			.split(LINE_SPLIT)
			.map(normalizeWindowsPath)
			.filter(isAbsolutePath);
		if (result.exitCode !== 0 && listedFiles.length === 0) {
			throw silentFailure(result, project ?? tsconfig);
		}

		for (const file of listedFiles) {
			unlistedFiles.delete(file);
		}

		const stopErrors = parseTscOutput(result.output, project ?? tsconfig);
		for (const file of stopErrors.keys()) {
			stoppedFiles.add(toFileKey(rootDir, file));
		}

		if (unlistedFiles.size === 0) {
			break;
		}
	}

	return { stoppedFiles, unlistedFiles };
}

async function confirmCheckAsync(
	options: CheckerSpawnOptions,
	diagnostics: RawErrorsMap,
): Promise<RawErrorsMap> {
	const { rootDir } = options;
	const testFiles = options.files.map((file) => normalizeWindowsPath(path.resolve(file)));
	const hiddenFiles = options.ignoreSourceErrors === true ? [...diagnostics.keys()] : [];
	const { stoppedFiles, unlistedFiles } = await searchProjectsAsync(
		options,
		new Set([...testFiles, ...hiddenFiles.map((file) => toFileKey(rootDir, file))]),
	);

	const omittedFiles = testFiles.filter((file) => unlistedFiles.has(file));
	if (omittedFiles.length > 0) {
		throw omittedFilesError(options, omittedFiles);
	}

	return new Map(
		Array.from(diagnostics, ([file, errors]) => {
			return stoppedFiles.has(toFileKey(rootDir, file))
				? [file, errors.map((error) => ({ ...error, stopsCheck: true as const }))]
				: [file, errors];
		}),
	);
}
