// Vendored from the monorepo, where these options are shared across every
// mutation-tested project. Edits here are overwritten on the next sync.

import type { PartialStrykerOptions } from "@stryker-mutator/api/core";
import { declareValuePlugin, PluginKind, type ValuePlugin } from "@stryker-mutator/api/plugin";
import type { babel } from "@stryker-mutator/instrumenter";

import { type } from "arktype";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

const ASSERT_MESSAGE_IGNORER = "assert-message";
const ENTRY_POINT_IGNORER = "entry-point";
const ARKTYPE_STATIC_SCHEMA_IGNORER = "arktype-static-schema";

const HELPER_FOLDER = /^\.\/(test\/helpers\/[^/]+)\//;

const STATIC_LEAVES = new Set(["BooleanLiteral", "NullLiteral", "NumericLiteral", "StringLiteral"]);

function isStaticDefinition(node: babel.NodePath["node"]): boolean {
	if (node.type === "ArrayExpression") {
		return node.elements.every((element) => element !== null && isStaticDefinition(element));
	}

	if (node.type === "ObjectExpression") {
		return node.properties.every(isStaticDefinition);
	}

	if (node.type === "ObjectProperty") {
		return (!node.computed || isStaticDefinition(node.key)) && isStaticDefinition(node.value);
	}

	if (node.type === "TemplateLiteral") {
		return node.expressions.length === 0;
	}

	return STATIC_LEAVES.has(node.type);
}

function isArktypeValueImport(specifier: babel.NodePath): boolean {
	const declaration = specifier.parentPath;
	return (
		declaration.isImportDeclaration() &&
		declaration.node.source.value === "arktype" &&
		declaration.node.importKind !== "type"
	);
}

function callsArktypeType(
	call: babel.NodePath<Extract<babel.NodePath["node"], { type: "CallExpression" }>>,
): boolean {
	const callee = call.get("callee");
	if (callee.isIdentifier()) {
		const specifier = callee.scope.getBinding(callee.node.name)?.path;
		if (specifier?.isImportSpecifier() !== true || specifier.node.importKind === "type") {
			return false;
		}

		const imported = specifier.get("imported");
		return (
			(imported.isIdentifier({ name: "type" }) ||
				imported.isStringLiteral({ value: "type" })) &&
			isArktypeValueImport(specifier)
		);
	}

	if (!callee.isMemberExpression() || callee.node.computed) {
		return false;
	}

	const namespace = callee.get("object");
	const specifier = namespace.isIdentifier()
		? namespace.scope.getBinding(namespace.node.name)?.path
		: undefined;
	return (
		callee.get("property").isIdentifier({ name: "type" }) &&
		specifier?.isImportNamespaceSpecifier() === true &&
		isArktypeValueImport(specifier)
	);
}

function isModuleConstInit(call: babel.NodePath): boolean {
	const declarator = call.parentPath;
	const declaration = declarator.parentPath;
	const container = declaration.parentPath;
	return (
		declarator.isVariableDeclarator() &&
		call.key === "init" &&
		declaration.isVariableDeclaration({ kind: "const" }) &&
		(container.isProgram() ||
			(container.isExportNamedDeclaration() && container.parentPath.isProgram()))
	);
}

function isInStaticArktypeCall(path: babel.NodePath): boolean {
	const call = path.find(({ listKey }) => listKey === "arguments")?.parentPath;
	return (
		call?.isCallExpression() === true &&
		call.node.arguments.every(isStaticDefinition) &&
		callsArktypeType(call) &&
		isModuleConstInit(call)
	);
}

const manifestSchema = type({
	"+": "ignore",
	"exports?": { "[string]": type("string").or({ "+": "ignore", "source?": "string" }) },
});

/** Reads the package manifest for a shared config. */
export interface ManifestFileSystem {
	/** Whether the manifest exists. */
	existsSync(path: string): boolean;
	/** The manifest contents as UTF-8. */
	readFileSync(path: string, encoding: "utf8"): string;
}

function readHelperFolders(manifestPath: string, fileSystem: ManifestFileSystem): Array<string> {
	if (!fileSystem.existsSync(manifestPath)) {
		return [];
	}

	const manifest = manifestSchema(JSON.parse(fileSystem.readFileSync(manifestPath, "utf8")));
	if (manifest instanceof type.errors) {
		throw new Error(`Invalid manifest ${manifestPath}: ${manifest.summary}`);
	}

	const folders = Object.values(manifest.exports ?? {}).flatMap((target) => {
		const source = typeof target === "string" ? target : target.source;
		const folder = source === undefined ? undefined : HELPER_FOLDER.exec(source)?.[1];
		return folder === undefined ? [] : [folder];
	});
	return [...new Set(folders)];
}

/**
 * Stryker's plugin loader reads this export by name.
 */
export const strykerPlugins: Array<ValuePlugin<PluginKind.Ignore>> = [
	declareValuePlugin(PluginKind.Ignore, ASSERT_MESSAGE_IGNORER, {
		shouldIgnore(path: babel.NodePath): string | undefined {
			if (path.listKey !== "arguments" || path.key !== 1) {
				return undefined;
			}

			const call = path.parentPath as babel.NodePath | null;
			if (
				call?.isCallExpression() !== true ||
				!call.get("callee").isIdentifier({ name: "assert" })
			) {
				return undefined;
			}

			return "An assert message is developer-facing text, not behavior.";
		},
	}),
	declareValuePlugin(PluginKind.Ignore, ENTRY_POINT_IGNORER, {
		shouldIgnore({ node }: babel.NodePath): string | undefined {
			if (
				node.type !== "IfStatement" ||
				node.test.type !== "MemberExpression" ||
				node.test.computed
			) {
				return undefined;
			}

			const { object, property } = node.test;
			if (property.type !== "Identifier" || property.name !== "main") {
				return undefined;
			}

			return object.type === "MetaProperty" && object.meta.name === "import"
				? "An import.meta.main block runs only when Node starts the file, never under a test."
				: undefined;
		},
	}),
	declareValuePlugin(PluginKind.Ignore, ARKTYPE_STATIC_SCHEMA_IGNORER, {
		shouldIgnore(path: babel.NodePath): string | undefined {
			return isInStaticArktypeCall(path)
				? "An ArkType definition at module load must stay static, so @ark/aot can precompile it."
				: undefined;
		},
	}),
];

/** The `vitest` options a project's config sets. */
export interface VitestRunnerOptions {
	/** The Vitest config file Stryker runs. */
	configFile: string;
	/** The Vitest test and hook timeout of each mutant run, in milliseconds. */
	mutantTimeout?: number;
	/** The Vitest projects Stryker runs. */
	project?: Array<string>;
	/** Whether mutant runs reuse the Vitest pool worker. */
	reuseWorkers?: boolean;
}

/**
 * The `break` threshold a run should enforce, given a package's own floor.
 *
 * A scoped run gets none: the diff invoker holds its changed lines to 100.
 *
 * @param floor - The package's measured floor, for an unscoped run.
 * @returns The threshold this run should break on, or `null` for none.
 */
export function scopedBreak(floor: number): null | number {
	return process.env["MUTATE_SCOPED"] === undefined ? floor : null;
}

/**
 * The `vitest` options for a project's config.
 *
 * @param configFile - The Vitest config file Stryker runs.
 * @returns The options for the config's `vitest` key.
 */
export function vitestOptions(configFile: string): VitestRunnerOptions {
	return { configFile, mutantTimeout: 100, project: ["unit"], reuseWorkers: true };
}

const BASE_CONFIG = {
	checkers: ["typescript"],
	concurrency: "75%",
	coverageAnalysis: "perTest",
	htmlReporter: { fileName: "reports/mutation/index.html" },
	ignorePatterns: [
		".eslintcache",
		"/coverage",
		"projectStructure.cache.json",
		"/dist",
		"/out-tsc",
		"/reports",
		"*.tgz",
	],
	ignorers: [ASSERT_MESSAGE_IGNORER, ENTRY_POINT_IGNORER, ARKTYPE_STATIC_SCHEMA_IGNORER],
	ignoreStatic: true,
	incremental: true,
	incrementalFile: "reports/stryker-incremental.json",
	jsonReporter: { fileName: "reports/mutation/mutation.json" },
	mutate: [
		"src/**/*.ts",
		"!src/**/*.spec.ts",
		"!src/**/*.spec-d.ts",
		"!src/**/*.test.ts",
		"!src/**/*.test-d.ts",
		"!src/**/*.bench.ts",
		"!src/**/*.d.ts",
	],
	plugins: [
		"@stryker-mutator/vitest-runner",
		"@stryker-mutator/typescript-checker",
		import.meta.url,
	],
	reporters: ["html", "clear-text", "progress", "json"],
	testRunner: "vitest",
	thresholds: { high: 100, low: 100 },
	timeoutMS: 2000,
} satisfies PartialStrykerOptions;

const NODE_FILE_SYSTEM = { existsSync, readFileSync } satisfies ManifestFileSystem;

/**
 * Creates the shared Stryker options for a package manifest.
 *
 * @param manifestPath - Path to the package.json that lists the helper exports.
 * @param fileSystem - File system used to read the manifest. Defaults to Node.
 * @returns The shared Stryker options with mutate globs for exported helpers.
 */
export function createSharedConfig(
	manifestPath: string,
	fileSystem: ManifestFileSystem = NODE_FILE_SYSTEM,
): PartialStrykerOptions {
	const config = structuredClone(BASE_CONFIG);
	for (const folder of readHelperFolders(manifestPath, fileSystem)) {
		config.mutate.push(
			`${folder}/**/*.ts`,
			`!${folder}/**/*.spec.ts`,
			`!${folder}/**/*.spec-d.ts`,
		);
	}

	return { ...config, thresholds: { ...config.thresholds, break: scopedBreak(100) } };
}

/** Stryker options every project's config starts from. */
export const sharedConfig: PartialStrykerOptions = createSharedConfig(
	join(process.cwd(), "package.json"),
);

export { type PartialStrykerOptions } from "@stryker-mutator/api/core";
