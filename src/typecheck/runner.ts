import * as path from "node:path";

import type { FileSystem } from "../file-system/file-system.ts";
import { nodeFileSystem } from "../file-system/file-system.ts";
import { normalizeWindowsPath } from "../paths/normalize-windows-path.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import { nodeChildProcessRunner } from "../process/child-process.ts";
import { RUN_TIMEOUT_MS } from "../protocol/limits.ts";
import { isLuauTypeTestFile } from "../test-files/test-file-kind.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import { spawnLuauCheckAsync } from "./luau/luau-check.ts";
import { collectLuauTestDefinitions } from "./luau/luau-collect.ts";
import { parseLuauOutput } from "./luau/luau-parse.ts";
import { DEFAULT_SPAWN_TIMEOUT } from "./spawn-checker.ts";
import type { CollectedFile, RawErrorsMap } from "./typecheck-types.ts";
import { collectTestDefinitions } from "./typescript/collect.ts";
import {
	createLocationsIndexMap,
	type FileInfo,
	mapErrorsToTests,
} from "./typescript/error-mapping.ts";
import { checkTypeScriptAsync } from "./typescript/typescript-check.ts";

/** Inputs for one type-test pass. */
export interface TypecheckOptions {
	/** What launches the checker. */
	childProcess?: ChildProcessRunner;
	/** The type-test files to check; empty checks the whole project. */
	files: Array<string>;
	/** Where the type-test sources are read. */
	fileSystem?: FileSystem;
	/** Hide non-test source errors that do not stop the type check. */
	ignoreSourceErrors?: boolean | undefined;
	/** How a package specifier becomes a path. */
	resolveModule?: (specifier: string) => string;
	/** The project root; diagnostics are keyed relative to it. */
	rootDir: string;
	/** Milliseconds the checker may take to launch. */
	spawnTimeout?: number | undefined;
	/** Milliseconds the checker run may take before it is killed. */
	timeout?: number | undefined;
	/** The tsconfig the checker uses. */
	tsconfig?: string | undefined;
}

export type CheckerSpawnOptions = TypecheckOptions & {
	childProcess: ChildProcessRunner;
	fileSystem: FileSystem;
	runTimeout: number;
	spawnTimeout: number;
};
/** The signature of {@link runTypecheckAsync}, for injection. */
export type RunTypecheck = typeof runTypecheckAsync;

interface TypeChecker {
	check: (options: CheckerSpawnOptions) => Promise<RawErrorsMap>;
	collect: (source: string, filePath: string) => CollectedFile;
}

interface CheckerRun {
	checker: TypeChecker;
	checkerFiles: Array<string>;
	diagnostics: RawErrorsMap;
}

/**
 * Type-check the Type Test files and map errors onto the tests.
 * @param options - The files, project root and checker settings.
 * @returns A Jest result with one case per Type Test.
 * @rejects When a checker fails to start or times out, when the TypeScript
 * checker fails with no diagnostic, or when the tsconfig omits a Type Test file.
 */
export async function runTypecheckAsync(options: TypecheckOptions): Promise<JestResult> {
	const { fileSystem = nodeFileSystem } = options;
	const startTime = Date.now();

	const runs = await runCheckersAsync({ ...options, fileSystem });

	const files = new Map<string, FileInfo>();
	const resolvedErrors: RawErrorsMap = new Map();
	for (const run of runs) {
		appendErrors(resolvedErrors, collectCheckerRun({ files, fileSystem, options, run }));
	}

	return mapErrorsToTests({
		errors: resolvedErrors,
		files,
		ignoreSourceErrors: options.ignoreSourceErrors,
		startTime,
	});
}

function appendErrors(errors: RawErrorsMap, additions: RawErrorsMap): void {
	for (const [key, errorList] of additions) {
		errors.set(key, [...(errors.get(key) ?? []), ...errorList]);
	}
}

function relativeKey(rootDirectory: string, filePath: string): string {
	return normalizeWindowsPath(
		path.relative(rootDirectory, path.resolve(rootDirectory, filePath)),
	);
}

function collectCheckerRun({
	files,
	fileSystem,
	options,
	run: { checker, checkerFiles, diagnostics },
}: {
	files: Map<string, FileInfo>;
	fileSystem: FileSystem;
	options: TypecheckOptions;
	run: CheckerRun;
}): RawErrorsMap {
	const checkerErrors: RawErrorsMap = new Map();
	for (const [errorPath, errorList] of diagnostics) {
		appendErrors(
			checkerErrors,
			new Map([[relativeKey(options.rootDir, errorPath), errorList]]),
		);
	}

	for (const filePath of checkerFiles) {
		const source = fileSystem.readFileSync(filePath, "utf-8");
		const key = normalizeWindowsPath(path.relative(options.rootDir, path.resolve(filePath)));
		const { definitions, locations, resolve } = checker.collect(source, key);
		files.set(key, { definitions, locations });
		checkerErrors.set(key, resolve(checkerErrors.get(key) ?? []));
	}

	return checkerErrors;
}

function selectTypeChecker(filePath: string): TypeChecker {
	return isLuauTypeTestFile(filePath) ? LUAU_CHECKER : TS_CHECKER;
}

async function runCheckersAsync(
	options: TypecheckOptions & { fileSystem: FileSystem },
): Promise<Array<CheckerRun>> {
	const spawnOptions = {
		...options,
		childProcess: options.childProcess ?? nodeChildProcessRunner,
		runTimeout: options.timeout ?? RUN_TIMEOUT_MS,
		spawnTimeout: options.spawnTimeout ?? DEFAULT_SPAWN_TIMEOUT,
	};
	const filesByChecker: Map<TypeChecker, Array<string>> = options.files.length > 0
		? Map.groupBy(options.files, selectTypeChecker)
		: new Map([[TS_CHECKER, []]]);

	return Promise.all(
		Array.from(filesByChecker, async ([checker, checkerFiles]) => {
			return {
				checker,
				checkerFiles,
				diagnostics: await checker.check({ ...spawnOptions, files: checkerFiles }),
			};
		}),
	);
}

async function checkLuauAsync(options: CheckerSpawnOptions): Promise<RawErrorsMap> {
	return parseLuauOutput(await spawnLuauCheckAsync(options));
}

const TS_CHECKER = {
	check: checkTypeScriptAsync,
	collect: (source) => {
		return {
			definitions: collectTestDefinitions(source),
			locations: createLocationsIndexMap(source),
			resolve: (diagnostics) => diagnostics,
		};
	},
} satisfies TypeChecker;

const LUAU_CHECKER = {
	check: checkLuauAsync,
	collect: collectLuauTestDefinitions,
} satisfies TypeChecker;
