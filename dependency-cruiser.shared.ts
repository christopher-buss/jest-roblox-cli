import { type } from "arktype";
import type { IConfiguration, IForbiddenRuleType, IRequiredRuleType } from "dependency-cruiser";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/** Import targets a shared rule allows for one project. */
export interface AllowedImports {
	/** Why the project needs the exemption; shown when the rule reports. */
	comment: string;
	/** Path patterns the rule lets this project import. */
	targets: ReadonlyArray<string>;
}

/** Settings of one project's dependency-cruiser config. */
export interface CruiserProjectOptions {
	/** Targets a shared rule lets this project import; each is an exemption. */
	allowedImports?: Partial<Record<ExemptibleRuleName, AllowedImports>>;
	/**
	 * Bare specifiers the type checker declares but no file on disk resolves.
	 */
	ambientModules?: ReadonlyArray<string>;
	/** Shared rules this project opts out of; each is a recorded retrofit. */
	disabledRules?: ReadonlyArray<SharedRuleName>;
	/** Extra path patterns the cruise skips. */
	exclude?: ReadonlyArray<string>;
	/** The production files allowed to import `node:fs`. */
	fileSystemSeam?: ReadonlyArray<string> | string;
	/** Project directory, relative to the workspace root. */
	projectRoot: string;
	/** Project-specific rules added after the shared rules. */
	rules?: ReadonlyArray<IForbiddenRuleType>;
	/** Directories that hold production source. */
	sourceRoots: ReadonlyArray<string>;
	/** Directory that holds the test tiers. */
	testRoot: string;
	/** Tsconfig file dependency-cruiser resolves imports with. */
	tsConfig: string;
	/**
	 * Directories of unit-test helpers; defaults to `<testRoot>/helpers/unit`.
	 */
	unitHelperRoots?: ReadonlyArray<string>;
}

type SharedRuleOptions = Pick<
	CruiserProjectOptions,
	"ambientModules" | "projectRoot" | "sourceRoots" | "testRoot"
>;

/** Names of the shared rules a project can opt out of. */
export type SharedRuleName =
	| "integration-does-not-import-other-suite-helpers"
	| "integration-imports-only-package-interface"
	| "neutral-fixtures-contain-no-production-access"
	| "neutral-helpers-do-not-touch-real-disk"
	| "only-file-system-seam-imports-node-fs"
	| "test-imports-use-package-alias"
	| "unit-specs-do-not-import-integration-helpers"
	| "unit-tier-does-not-import-workspace-helpers"
	| "unit-tier-does-not-touch-real-disk";

/** Names of the rules that check spec file structure. */
type StructureRuleName = "no-cross-spec-imports" | "unit-spec-imports-only-sibling";

const SPEC_OR_TYPE_TEST = "[.]spec(?:-d)?[.]tsx?$";
const GENERATED_DIRECTORIES = ["coverage", "dist", "out", "out-test", "out-tsc", "reports"];

/** Names of the rules that accept per-project allowed imports. */
export type ExemptibleRuleName = SharedRuleName | StructureRuleName;

const exportSourcesSchema = type({
	"+": "ignore",
	"exports?": {
		"[string]": type("string")
			.pipe((): Array<string> => [])
			.or(
				type({ "+": "ignore", "source": "string" }).pipe(({ source }): Array<string> => {
					return [source];
				}),
			),
	},
});

function readPublishedSourceEntries(projectRoot: string): ReadonlyArray<string> {
	const manifestPath = path.join(import.meta.dirname, projectRoot, "package.json");
	const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
	const result = exportSourcesSchema(parsed);
	if (result instanceof type.errors) {
		throw new Error(`Invalid manifest ${manifestPath}: ${result.summary}`);
	}

	return Object.values(result.exports ?? {}).flatMap((sources) => {
		return sources.map((source) => path.posix.join(projectRoot, source));
	});
}

function alternation(literals: ReadonlyArray<string>): string {
	return `(?:${literals.map((literal) => RegExp.escape(literal)).join("|")})`;
}

function pathPrefix(...roots: ReadonlyArray<string>): string {
	return roots.includes("") ? "^" : `^${alternation(roots)}(?:/|$)`;
}

function createImportRules({
	ambientModules = [],
	projectRoot,
	sourceRoots,
	testRoot,
}: SharedRuleOptions): ReadonlyArray<IForbiddenRuleType> {
	return [
		{
			name: "no-production-to-test",
			from: {
				path: pathPrefix(...sourceRoots),
				pathNot: SPEC_OR_TYPE_TEST,
			},
			severity: "error",
			to: {
				path: pathPrefix(testRoot),
			},
		},
		{
			name: "no-unresolvable-project-imports",
			from: {
				path: pathPrefix(projectRoot),
				pathNot: pathPrefix(`${testRoot}/fixtures`),
			},
			severity: "error",
			to: {
				couldNotResolve: true,
				...(ambientModules.length > 0
					? { pathNot: `^${alternation(ambientModules)}$` }
					: {}),
			},
		},
	];
}

function createStructureRules(
	sourceRoots: ReadonlyArray<string>,
): ReadonlyArray<IForbiddenRuleType & { name: StructureRuleName }> {
	const production = pathPrefix(...sourceRoots);
	const spec = `^${alternation(sourceRoots)}/.+[.]spec[.]tsx?$`;

	return [
		{
			name: "no-cross-spec-imports",
			from: {
				path: spec,
			},
			severity: "error",
			to: {
				path: spec,
			},
		},
		{
			name: "unit-spec-imports-only-sibling",
			from: {
				path: `^(${alternation(sourceRoots)}/.+)[.]spec[.]tsx?$`,
			},
			severity: "error",
			to: {
				dependencyTypesNot: ["type-only"],
				path: production,
				pathNot: "^$1[.](?:d[.]ts|tsx?|mts|mjs)$",
			},
		},
	];
}

type TierRuleOptions = Pick<CruiserProjectOptions, "projectRoot" | "sourceRoots" | "testRoot"> & {
	fileSystemSeam: ReadonlyArray<string> | string | undefined;
	unitHelperRoots: ReadonlyArray<string> | undefined;
};

function createTierRules({
	fileSystemSeam,
	projectRoot,
	sourceRoots,
	testRoot,
	unitHelperRoots = [`${testRoot}/helpers/unit`],
}: TierRuleOptions): ReadonlyArray<IForbiddenRuleType & { name: SharedRuleName }> {
	const production = pathPrefix(...sourceRoots);
	const unitSpec = `^${alternation(sourceRoots)}/.+[.]spec[.]tsx?$`;
	const unitHelpers = pathPrefix(...unitHelperRoots);
	const integration = [
		pathPrefix(`${testRoot}/integration`),
		pathPrefix(`${testRoot}/helpers/integration`),
	];
	const publishedEntries = readPublishedSourceEntries(projectRoot);
	const publishedEntryPaths =
		publishedEntries.length > 0 ? [`^${alternation(publishedEntries)}$`] : [];

	const projectDirectory = projectRoot === "" ? "" : `${RegExp.escape(projectRoot)}/`;
	const testAliasRule = {
		name: "test-imports-use-package-alias" as const,
		comment:
			"Imports into the test tree use #test so they do not depend on caller depth; a helper's spec or type spec imports its sibling relatively.",
		severity: "error" as const,
	};
	const testAliasTarget = {
		dependencyTypes: ["local" as const],
		dependencyTypesNot: ["aliased-subpath-import" as const, "aliased-tsconfig-paths" as const],
		path: pathPrefix(testRoot),
	};

	return [
		{
			...testAliasRule,
			from: {
				path: pathPrefix(projectRoot),
				pathNot: [pathPrefix(`${testRoot}/fixtures`), SPEC_OR_TYPE_TEST],
			},
			to: {
				...testAliasTarget,
				pathNot: pathPrefix(`${testRoot}/fixtures`),
			},
		},
		{
			...testAliasRule,
			from: {
				path: `^(${projectDirectory}.+)[.]spec(?:-d)?[.]tsx?$`,
				pathNot: pathPrefix(`${testRoot}/fixtures`),
			},
			to: {
				...testAliasTarget,
				pathNot: [pathPrefix(`${testRoot}/fixtures`), "^$1[.]tsx?$"],
			},
		},

		{
			name: "integration-imports-only-package-interface",
			from: {
				path: integration,
				pathNot: publishedEntryPaths,
			},
			severity: "error",
			to: {
				path: production,
				pathNot: publishedEntryPaths,
			},
		},
		{
			name: "unit-specs-do-not-import-integration-helpers",
			from: {
				path: unitSpec,
			},
			severity: "error",
			to: {
				path: pathPrefix(`${testRoot}/helpers/integration`),
			},
		},
		{
			name: "only-file-system-seam-imports-node-fs",
			comment:
				"Production takes a FileSystem; only its disk Adapter file may import node:fs.",
			from: {
				path: production,
				pathNot: [
					...[fileSystemSeam ?? []].flat().map((seam) => `^${RegExp.escape(seam)}$`),
					"[.]spec[.]tsx?$",
				],
			},
			severity: "error",
			to: {
				dependencyTypes: ["core"],
				path: "^(?:node:)?fs(?:/promises)?$",
			},
		},
		{
			name: "unit-tier-does-not-touch-real-disk",
			comment: "Unit specs seed an in-memory file system; real disk belongs to integration.",
			from: {
				path: [unitSpec, unitHelpers],
			},
			severity: "error",
			to: {
				dependencyTypes: ["core"],
				path: "^(?:node:)?(?:fs|fs/promises|os)$",
			},
		},
		{
			name: "integration-does-not-import-other-suite-helpers",
			from: {
				path: integration,
			},
			severity: "error",
			to: {
				path: pathPrefix(`${testRoot}/helpers/e2e`, `${testRoot}/helpers/unit`),
			},
		},
		{
			name: "unit-tier-does-not-import-workspace-helpers",
			comment: "Workspace helpers write to real disk.",
			from: {
				path: [unitSpec, unitHelpers],
			},
			severity: "error",
			to: {
				path: pathPrefix(`${testRoot}/helpers/workspace`),
			},
		},
		{
			name: "neutral-fixtures-contain-no-production-access",
			from: {
				path: [
					pathPrefix(`${testRoot}/fixtures`),
					`^${RegExp.escape(testRoot)}/helpers/(?!e2e(?:/|$)|integration(?:/|$)|unit(?:/|$))`,
				],
			},
			severity: "error",
			to: {
				path: production,
			},
		},
		{
			name: "neutral-helpers-do-not-touch-real-disk",
			comment: "Any test kind may import a neutral helper, the unit tier included.",
			from: {
				path: [
					pathPrefix(`${testRoot}/fixtures`),
					`^${RegExp.escape(testRoot)}/helpers/(?!(?:contract|e2e|integration|luau|memory|unit|workspace)/)`,
				],
			},
			severity: "error",
			to: {
				dependencyTypes: ["core"],
				path: "^(?:node:)?(?:fs|fs/promises|os)$",
			},
		},
	];
}

function hasLibraryLayout(projectRoot: string): boolean {
	return fs.existsSync(path.resolve(import.meta.dirname, projectRoot, "src/lib"));
}

function createLibraryLayoutRules(projectRoot: string): {
	forbidden: ReadonlyArray<IForbiddenRuleType>;
	required: ReadonlyArray<IRequiredRuleType>;
} {
	const own = `^${RegExp.escape(projectRoot)}/`;
	const source = `${own}src/`;
	const library = `${source}lib/`;
	const entry = `${source}[^/]+[.]tsx?$`;

	return {
		forbidden: [
			{
				name: "internals-live-in-lib",
				comment: "A package's private TypeScript lives in src/lib.",
				from: {
					path: own,
				},
				severity: "error",
				to: {
					path: `${source}(?!lib/)[^/]+/.+[.]tsx?$`,
				},
			},
			{
				name: "internals-through-own-entrypoints",
				comment:
					"Implementation imports its own lib modules directly, never back through an entry point, the edge that closes a require cycle.",
				from: {
					path: `${source}[^/]+/`,
				},
				severity: "error",
				to: {
					path: entry,
				},
			},
			{
				name: "entrypoint-has-no-unit-spec",
				comment:
					"An entry point owns a *.spec-d.ts type test; test/integration covers it at run time.",
				from: {
					path: `${source}[^/]+[.]spec[.]tsx?$`,
				},
				severity: "error",
				to: {},
			},
			{
				name: "lib-is-self-contained",
				comment:
					"src/lib reaches nothing of its own package outside src/lib. A colocated spec is exempt, drawing its fixtures through #test/.",
				from: {
					path: library,
					pathNot: SPEC_OR_TYPE_TEST,
				},
				severity: "error",
				to: {
					path: own,
					pathNot: library,
				},
			},
		],
		required: [
			{
				name: "entrypoint-reexports-lib",
				comment: "An entry point exposes code from its own src/lib.",
				module: {
					path: entry,
					pathNot: [SPEC_OR_TYPE_TEST, "[.]d[.]ts$"],
				},
				severity: "error",
				to: {
					path: library,
				},
			},
			{
				name: "colocated-spec-covers-its-subject",
				comment: "A spec named after a src/lib module imports that module.",
				module: {
					path: `${library}(.+)[.]spec[.]tsx?$`,
				},
				severity: "error",
				to: {
					path: `${library}$1[.](?:d[.]ts|tsx?)$`,
				},
			},
		],
	};
}

function withAllowedImports(
	rule: IForbiddenRuleType,
	allowed: AllowedImports | undefined,
): IForbiddenRuleType {
	if (allowed === undefined || !("to" in rule)) {
		return rule;
	}

	return {
		...rule,
		comment: allowed.comment,
		to: {
			...rule.to,
			pathNot: [rule.to.pathNot ?? [], allowed.targets].flat(),
		},
	};
}

function generatedOutput(projectRoot: string): string {
	return `^${RegExp.escape(projectRoot)}/${alternation(GENERATED_DIRECTORIES)}/`;
}

function assertTypeScriptResolves(): void {
	createRequire(import.meta.resolve("dependency-cruiser")).resolve("typescript");
}

/**
 * Builds a project's dependency-cruiser config from the shared rules.
 *
 * @param options - The project's layout, exemptions and extra rules.
 * @returns The config to export from `dependency-cruiser.config.ts`.
 */
export function createConfig({
	allowedImports = {},
	ambientModules = [],
	disabledRules = [],
	exclude = [],
	fileSystemSeam,
	projectRoot,
	rules = [],
	sourceRoots,
	testRoot,
	tsConfig,
	unitHelperRoots,
}: CruiserProjectOptions): IConfiguration {
	assertTypeScriptResolves();
	const tierRules = createTierRules({
		fileSystemSeam,
		projectRoot,
		sourceRoots,
		testRoot,
		unitHelperRoots,
	});
	const exemptibleRules = [
		...createStructureRules(sourceRoots),
		...tierRules.filter(({ name }) => !disabledRules.includes(name)),
	];
	const libraryLayoutRules = hasLibraryLayout(projectRoot)
		? createLibraryLayoutRules(projectRoot)
		: undefined;

	return {
		forbidden: [
			...createImportRules({ ambientModules, projectRoot, sourceRoots, testRoot }),
			...exemptibleRules.map((rule) => withAllowedImports(rule, allowedImports[rule.name])),
			...(libraryLayoutRules?.forbidden ?? []),
			...rules,
		],
		options: {
			combinedDependencies: false,
			doNotFollow: ["node_modules", `^(?!${pathPrefix(projectRoot)})`],
			enhancedResolveOptions: {
				conditionNames: ["source", "types", "import", "node", "default"],
				exportsFields: ["exports"],
			},
			exclude: {
				path: [generatedOutput(projectRoot), "/[.]tmp/", "/[.]stryker-tmp/", ...exclude],
			},
			tsConfig: {
				fileName: tsConfig,
			},
			tsPreCompilationDeps: true,
		},
		required: [...(libraryLayoutRules?.required ?? [])],
	};
}
