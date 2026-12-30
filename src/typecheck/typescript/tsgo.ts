import { type } from "arktype";
import { parseJSONC } from "confbox";
import { createRequire } from "node:module";
import * as path from "node:path";
import process from "node:process";

import { ConfigError } from "../../config/errors.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { CheckerSpawnOptions, TypecheckOptions } from "../runner.ts";
import { type CheckerResult, spawnCheckerAsync } from "../spawn-checker.ts";

const CHECKER_REQUIREMENT =
	"Type tests need 'typescript' 5.6 or later, 'tsrs', or '@typescript/native' 7 or later.";

const CHECKER_HINT = "npm install -D typescript@5, or run without --typecheck/--typecheckOnly.";

const TSGO_PACKAGES = [
	{ name: "tsrs", bin: "tsrs", minimum: "0.0.0" },
	{ name: "@typescript/native", bin: "tsc", minimum: "7.0.0" },
	{ name: "typescript", bin: "tsc", minimum: "5.6.0" },
] as const;

const tsgoManifestSchema = type({
	"bin?": { "[string]": "string > 0" },
	"version": "string",
});

const projectTsconfigSchema = type({
	"compilerOptions?": {
		"composite?": "boolean",
	},
	"references?": type({ path: "string" }).array(),
});

const LIST_PROGRAM_ARGS = [
	"--noEmit",
	"--noCheck",
	"--composite",
	"false",
	"--incremental",
	"false",
	"--pretty",
	"false",
	"--listFiles",
] as const;

export const DEFAULT_TSCONFIG = "tsconfig.json";

export async function spawnTsgoAsync(options: CheckerSpawnOptions): Promise<CheckerResult> {
	return runTsgoAsync(options, buildTsgoArgs(options, isCompositeProject(options)));
}

export async function listProgramAsync(
	options: CheckerSpawnOptions,
	tsconfigPath: string | undefined,
): Promise<CheckerResult> {
	const project = tsconfigPath === undefined ? [] : ["-p", tsconfigPath];
	return runTsgoAsync(options, [...LIST_PROGRAM_ARGS, ...project]);
}

export function* walkCheckedProjects(
	options: CheckerSpawnOptions,
): Generator<string | undefined, void> {
	const { fileSystem, rootDir, tsconfig } = options;
	const rootPath = path.resolve(rootDir, tsconfig ?? DEFAULT_TSCONFIG);
	yield tsconfig === undefined ? undefined : rootPath;

	if (isCompositeProject(options)) {
		yield* walkReferences({ fileSystem, visited: new Set() }, rootPath);
	}
}

async function runTsgoAsync(
	options: CheckerSpawnOptions,
	args: ReadonlyArray<string>,
): Promise<CheckerResult> {
	const { childProcess, fileSystem, runTimeout, spawnTimeout } = options;
	const tsgoScript = resolveTsgoScript(options.resolveModule ?? defaultResolveModule, fileSystem);
	return spawnCheckerAsync({
		args: [tsgoScript, ...args],
		childProcess,
		command: process.execPath,
		cwd: options.rootDir,
		label: "TypeScript",
		runTimeout,
		spawnTimeout,
	});
}

function readProjectTsconfig(
	fileSystem: FileSystem,
	tsconfigPath: string,
): typeof projectTsconfigSchema.infer {
	return projectTsconfigSchema.assert(parseJSONC(fileSystem.readFileSync(tsconfigPath, "utf-8")));
}

function isCompositeProject({ fileSystem, rootDir, tsconfig }: CheckerSpawnOptions): boolean {
	const tsconfigPath = path.resolve(rootDir, tsconfig ?? DEFAULT_TSCONFIG);

	try {
		return readProjectTsconfig(fileSystem, tsconfigPath).compilerOptions?.composite === true;
	} catch (err) {
		if (tsconfig !== undefined) {
			const message = err instanceof Error ? err.message : String(err);
			process.stderr.write(
				`Warning: could not read tsconfig "${tsconfigPath}": ${message}\n`,
			);
		}

		return false;
	}
}

function resolveReference(tsconfigPath: string, reference: string): string {
	const referencePath = path.resolve(path.dirname(tsconfigPath), reference);
	return referencePath.endsWith(".json")
		? referencePath
		: path.join(referencePath, DEFAULT_TSCONFIG);
}

function* walkReferences(
	walk: { fileSystem: FileSystem; visited: Set<string> },
	tsconfigPath: string,
): Generator<string, void> {
	const { references = [] } = readProjectTsconfig(walk.fileSystem, tsconfigPath);
	for (const reference of references) {
		const project = resolveReference(tsconfigPath, reference.path);
		if (walk.visited.has(project)) {
			continue;
		}

		walk.visited.add(project);
		yield project;
		yield* walkReferences(walk, project);
	}
}

const requireFromHere = createRequire(import.meta.url);

function defaultResolveModule(specifier: string): string {
	return requireFromHere.resolve(specifier);
}

function resolveManifest(
	resolveModule: (specifier: string) => string,
	packageName: string,
): string | undefined {
	try {
		return resolveModule(`${packageName}/package.json`);
	} catch (err) {
		if (err instanceof Error && "code" in err && err.code === "MODULE_NOT_FOUND") {
			return undefined;
		}

		throw err;
	}
}

function resolveTsgoScript(
	resolveModule: (specifier: string) => string,
	fileSystem: FileSystem,
): string {
	const outdated: Array<string> = [];
	for (const { name, bin: binName, minimum } of TSGO_PACKAGES) {
		const packageJsonPath = resolveManifest(resolveModule, name);
		if (packageJsonPath === undefined) {
			continue;
		}

		const { bin, version } = tsgoManifestSchema.assert(
			JSON.parse(fileSystem.readFileSync(packageJsonPath, "utf-8")),
		);
		const script = bin?.[binName];
		if (version.localeCompare(minimum, "en", { numeric: true }) < 0) {
			outdated.push(`Found '${name}' ${version}, but it must be ${minimum} or later.`);
		} else if (script !== undefined) {
			return path.join(path.dirname(packageJsonPath), script);
		}
	}

	const findings = outdated.length > 0 ? outdated : ["No usable one is installed."];
	throw new ConfigError([CHECKER_REQUIREMENT, ...findings].join(" "), CHECKER_HINT);
}

function buildTsgoArgs(options: TypecheckOptions, isComposite: boolean): Array<string> {
	const args: Array<string> = [];

	if (isComposite) {
		args.push("--build", "--emitDeclarationOnly");
	} else {
		args.push("--noEmit");
	}

	args.push("--noCheck", "false", "--pretty", "false");

	if (options.tsconfig !== undefined) {
		const resolvedTsconfig = path.resolve(options.rootDir, options.tsconfig);
		if (isComposite) {
			args.push(resolvedTsconfig);
		} else {
			args.push("-p", resolvedTsconfig);
		}
	}

	return args;
}
