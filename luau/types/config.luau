--!strict
-- Generated from the config schema by scripts/write-luau-config-types.run.ts. Do not edit.
--[=[
	@class JestRobloxConfig

	The types of a jest-roblox config file.
]=]

--[=[
	@type Backend "auto" | "open-cloud" | "r-engine" | "studio" | "studio-cli" | "studio-mcp"
	@within JestRobloxConfig

	Execution backend that runs the tests.
]=]
export type Backend = "auto" | "open-cloud" | "r-engine" | "studio" | "studio-cli" | "studio-mcp"

--[=[
	@type CoverageReporter "clover" | "cobertura" | "html" | "html-spa" | "json" | "json-summary" | "lcov" | "lcovonly" | "none" | "teamcity" | "text" | "text-lcov" | "text-summary"
	@within JestRobloxConfig

	Name of an Istanbul coverage reporter.
]=]
export type CoverageReporter =
	"clover"
	| "cobertura"
	| "html"
	| "html-spa"
	| "json"
	| "json-summary"
	| "lcov"
	| "lcovonly"
	| "none"
	| "teamcity"
	| "text"
	| "text-lcov"
	| "text-summary"

--[=[
	@type FormatterEntry { "default" | "json" | { [string]: never } | "agent" | { maxFailures: number?, [string]: never } | "github-actions" | { displayAnnotations: boolean?, jobSummary: { enabled: boolean?, fileLinks: { commitHash: string?, repository: string?, workspacePath: string?, [string]: never }?, outputPath: string?, [string]: never }?, [string]: never } } | "agent" | "default" | "github-actions" | "json"
	@within JestRobloxConfig

	A formatter name, or a `[name, options]` pair.
]=]
export type FormatterEntry =
	{
		"default" | "json" | {
			[string]: never,
		} | "agent" | {
			maxFailures: number?,
			[string]: never,
		} | "github-actions" | {
			displayAnnotations: boolean?,
			jobSummary: {
				enabled: boolean?,
				fileLinks: {
					commitHash: string?,
					repository: string?,
					workspacePath: string?,
					[string]: never,
				}?,
				outputPath: string?,
				[string]: never,
			}?,
			[string]: never,
		}
	}
	| "agent"
	| "default"
	| "github-actions"
	| "json"

--[=[
	@interface DisplayName
	@within JestRobloxConfig
	.color string -- Colour applied to the label (e.g. `"magenta"`, `"white"`).
	.name string -- The label shown in reporter output.

	A reporter label with a colour, used to tag a project's output.
]=]
export type DisplayName = {
	color: string,
	name: string,
	[string]: never,
}

--[=[
	@interface SnapshotFormatOptions
	@within JestRobloxConfig
	.callToJSON boolean? -- Call a value's `toJSON` method (when present) before serializing it.
	.escapeRegex boolean? -- Escape regex special characters in string snapshots.
	.escapeString boolean? -- Escape backslashes and quotes in string snapshots.
	.indent number? -- Number of spaces per indentation level.
	.maxDepth number? -- Maximum depth of nested objects/arrays to print before collapsing.
	.min boolean? -- Print on a single line with no indentation.
	.printBasicPrototype boolean? -- Print the `Object`/class prototype name for plain objects.
	.printFunctionName boolean? -- Print function names instead of `[Function]`.

	Pretty-format options controlling how snapshots are serialized.
]=]
export type SnapshotFormatOptions = {
	callToJSON: boolean?,
	escapeRegex: boolean?,
	escapeString: boolean?,
	indent: number?,
	maxDepth: number?,
	min: boolean?,
	printBasicPrototype: boolean?,
	printFunctionName: boolean?,
	[string]: never,
}

--[=[
	@interface CoverageThreshold
	@within JestRobloxConfig
	.branches number? -- Minimum branch coverage percentage.
	.functions number? -- Minimum function coverage percentage.
	.lines number? -- Minimum line coverage percentage.
	.statements number? -- Minimum statement coverage percentage.

	Minimum coverage percentages; the run fails below any.
]=]
export type CoverageThreshold = {
	branches: number?,
	functions: number?,
	lines: number?,
	statements: number?,
	[string]: never,
}

--[=[
	@interface TypecheckConfig
	@within JestRobloxConfig
	.enabled boolean? -- Enable Type Tests; other fields do not enable them. Default `false`.
	.exclude ({ string } | ((below: { string }) -> { string }))? -- Globs excluded from Type Test discovery.
	.ignoreSourceErrors boolean? -- Hide non-test source errors that do not stop the type check. Default `false`.
	.include ({ string } | ((below: { string }) -> { string }))? -- Type Test globs; derived from the runtime `include` when unset.
	.only boolean? -- Run only Type Tests; implies `enabled`. Default `false`.
	.spawnTimeout number? -- Milliseconds to wait for the TypeScript checker to start. Default `10000`.
	.tsconfig string? -- Custom tsconfig used for type checking (root-only in projects mode).

	Host-only Type Test config, at root and per-project `test:`.
]=]
export type TypecheckConfig = {
	enabled: boolean?,
	exclude: ({ string } | ((below: { string }) -> { string }))?,
	ignoreSourceErrors: boolean?,
	include: ({ string } | ((below: { string }) -> { string }))?,
	only: boolean?,
	spawnTimeout: number?,
	tsconfig: string?,
	[string]: never,
}

--[=[
	@interface ProjectTestConfig
	@within JestRobloxConfig
	.automock boolean? -- Automatically mock every required module. Default `false`.
	.clearMocks boolean? -- Clear every mock before each test. Default `false`.
	.displayName string | DisplayName -- Reporter label for this project. Must be unique across projects.
	.exclude ({ string } | ((below: { string }) -> { string }))? -- Globs subtracted from this project's Runtime Test discovery.
	.include { string } | ((below: { string }) -> { string }) -- Globs selecting this project's test files, relative to `root`.
	.injectGlobals boolean? -- Inject Jest's globals into the test environment. Default `true`.
	.mockDataModel boolean? -- Give each test file a fresh mock DataModel. Default `false`.
	.outDir string? -- Compiled-output directory of the project's `.luau`.
	.projectTimeout number? -- Budget in ms for one project's Jest run. Default `60000`; `0` = off.
	.resetMocks boolean? -- Reset every mock before each test. Default `false`.
	.resetModules boolean? -- Reset the module registry before each test. Default `false`.
	.restoreMocks boolean? -- Restore `spyOn` mocks before each test. Default `false`.
	.root string? -- Base path for this project's `include`, `exclude`, and `outDir`.
	.setupFiles ({ string } | ((below: { string }) -> { string }))? -- Modules run before the test framework is installed: package specifiers such as `@scope/pkg/setup`, or paths relative to `rootDir` such as `./test/setup.ts`.
	.setupFilesAfterEnv ({ string } | ((below: { string }) -> { string }))? -- Modules run after the framework is installed, before each test file. Takes the same entries as `setupFiles`.
	.slowTestThreshold number? -- Seconds after which a single test is reported as slow. Default `5`.
	.snapshotFormat SnapshotFormatOptions? -- Pretty-format options controlling how snapshots are serialized.
	.snapshotSerializers ({ string } | ((below: { string }) -> { string }))? -- DataModel paths to custom snapshot serializer modules.
	.testEnvironment string? -- Test environment used to run the tests.
	.testEnvironmentOptions ({ [string]: unknown } | string)? -- Options forwarded to the test environment.
	.testMatch ({ string } | ((below: { string }) -> { string }))? -- Glob patterns Jest uses to detect test files.
	.testPathIgnorePatterns ({ string } | ((below: { string }) -> { string }))? -- Regex patterns of test file paths to skip. Joins the default list. Use a function to remove a default item.
	.testRegex (string | { string })? -- Regex pattern(s) Jest uses to detect test files.
	.testTimeout number? -- Default per-test timeout in milliseconds. Default `5000`.
	.typecheck TypecheckConfig? -- Host-only Type Test config.

	Jest-passthrough keys valid only per-project (under `projects[N].test`).
]=]
export type ProjectTestConfig = {
	automock: boolean?,
	clearMocks: boolean?,
	displayName: string | DisplayName,
	exclude: ({ string } | ((below: { string }) -> { string }))?,
	include: { string } | ((below: { string }) -> { string }),
	injectGlobals: boolean?,
	mockDataModel: boolean?,
	outDir: string?,
	projectTimeout: number?,
	resetMocks: boolean?,
	resetModules: boolean?,
	restoreMocks: boolean?,
	root: string?,
	setupFiles: ({ string } | ((below: { string }) -> { string }))?,
	setupFilesAfterEnv: ({ string } | ((below: { string }) -> { string }))?,
	slowTestThreshold: number?,
	snapshotFormat: SnapshotFormatOptions?,
	snapshotSerializers: ({ string } | ((below: { string }) -> { string }))?,
	testEnvironment: string?,
	testEnvironmentOptions: ({ [string]: unknown } | string)?,
	testMatch: ({ string } | ((below: { string }) -> { string }))?,
	testPathIgnorePatterns: ({ string } | ((below: { string }) -> { string }))?,
	testRegex: (string | { string })?,
	testTimeout: number?,
	typecheck: TypecheckConfig?,
	[string]: never,
}

--[=[
	@interface InlineProjectConfig
	@within JestRobloxConfig
	.test ProjectTestConfig -- The project's Jest options.

	An inline project entry in `projects`.
]=]
export type InlineProjectConfig = {
	test: ProjectTestConfig,
	[string]: never,
}

--[=[
	@interface GlobalTestConfig
	@within JestRobloxConfig
	.all boolean? -- Run every test: turns off `--changed`. Default `false`.
	.automock boolean? -- Automatically mock every required module. Default `false`.
	.bail (number | boolean)? -- Stop the run after `n` failing test suites. Default `0`.
	.changedSince string? -- Run only tests affected by files changed since the given git ref.
	.ci boolean? -- Assume a CI environment, which disables writing new snapshots.
	.clearCache boolean? -- Clear Jest's transform cache before running, then exit.
	.clearMocks boolean? -- Clear every mock before each test. Default `false`.
	.collectCoverage boolean? -- Collect code coverage during the run. Default `false`.
	.collectCoverageFrom ({ string } | ((below: { string }) -> { string }))? -- Globs of the source files the coverage report holds, used as written. A matching file no test loads reports 0%. Unset or empty: the files the run loaded, minus `.client` and `.server` scripts.
	.coverage boolean? -- Alias for `collectCoverage`.
	.coverageCopyIgnorePatterns ({ string } | ((below: { string }) -> { string }))? -- Globs for files a coverage run does not copy into the place. Joins the default list. Use a function to remove a default item.
	.coverageDirectory string? -- Directory coverage reports are written to. Default `"coverage"`.
	.coverageOwnership { complete: boolean, files: { { origin: "generated", path: string, sha256: string, source: { path: string, sha256: string, [string]: never }, sourceMap: { path: string, sha256: string, [string]: never }, [string]: unknown } | { origin: "native", path: string, [string]: never } } | ((below: { { origin: "generated", path: string, sha256: string, source: { path: string, sha256: string, [string]: never }, sourceMap: { path: string, sha256: string, [string]: never }, [string]: unknown } | { origin: "native", path: string, [string]: never } }) -> { { origin: "generated", path: string, sha256: string, source: { path: string, sha256: string, [string]: never }, sourceMap: { path: string, sha256: string, [string]: never }, [string]: unknown } | { origin: "native", path: string, [string]: never } }), issues: ({ { path: string, reason: string, [string]: never } } | ((below: { { path: string, reason: string, [string]: never } }) -> { { path: string, reason: string, [string]: never } }))?, [string]: never }? -- The origin of each compiled Luau file. Without it, a file with a source map beside it is reported at its source locations.
	.coveragePathIgnorePatterns ({ string } | ((below: { string }) -> { string }))? -- Globs excluded from coverage collection. Joins the default list. Use a function to remove a default item.
	.coverageReporters ({ CoverageReporter } | ((below: { CoverageReporter }) -> { CoverageReporter }))? -- Istanbul reporters to emit. Default `["text", "lcov"]`.
	.coverageThreshold CoverageThreshold? -- Minimum coverage percentages; the run fails below any.
	.debug boolean? -- Print Jest's resolved config and debugging info.
	.displayName (string | DisplayName)? -- Reporter label for the whole run: a string, or `{ name, color }`.
	.env string? -- Test environment to use, forwarded to the Jest runtime.
	.exclude ({ string } | ((below: { string }) -> { string }))? -- Globs subtracted from Runtime Test discovery.
	.expand boolean? -- Show full diffs and error output instead of truncating.
	.globals string? -- A JSON string of globals to expose in every test environment.
	.include ({ string } | ((below: { string }) -> { string }))? -- Per-project globs selecting Runtime Test files.
	.injectGlobals boolean? -- Inject Jest's globals into the test environment. Default `true`.
	.maxWorkers (number | string)? -- Maximum worker count, or a percentage string like `"50%"`.
	.mockDataModel boolean? -- Give each test file a fresh mock DataModel. Default `false`.
	.noStackTrace boolean? -- Omit stack traces from failure output.
	.outDir string? -- Default compiled-output directory for test discovery.
	.passWithNoTests boolean? -- Exit `0` even when no tests are found. Default `false`.
	.preset string? -- Name of a preset that supplies base Jest config.
	.projects ({ string | InlineProjectConfig } | ((below: { string | InlineProjectConfig }) -> { string | InlineProjectConfig }))? -- Per-project configs for a multi-project run.
	.projectTimeout number? -- Budget in ms for one project's Jest run. Default `60000`; `0` = off.
	.reporters ({ string } | ((below: { string }) -> { string }))? -- Reporter modules (DataModel paths) used to format results.
	.resetMocks boolean? -- Reset every mock before each test. Default `false`.
	.resetModules boolean? -- Reset the module registry before each test. Default `false`.
	.restoreMocks boolean? -- Restore `spyOn` mocks before each test. Default `false`.
	.roots ({ string } | ((below: { string }) -> { string }))? -- Root directories Jest scans for tests and modules.
	.runInBand boolean? -- Run all tests serially in the current process instead of in workers.
	.selectProjects ({ string } | ((below: { string }) -> { string }))? -- Run only the projects whose `displayName` is listed.
	.setupFiles ({ string } | ((below: { string }) -> { string }))? -- Modules run before the test framework is installed: package specifiers such as `@scope/pkg/setup`, or paths relative to `rootDir` such as `./test/setup.ts`.
	.setupFilesAfterEnv ({ string } | ((below: { string }) -> { string }))? -- Modules run after the framework is installed, before each test file. Takes the same entries as `setupFiles`.
	.showConfig boolean? -- Print the resolved config and exit without running tests.
	.silent boolean? -- Suppress test `print`/console output. Default `false`.
	.slowTestThreshold number? -- Seconds after which a single test is reported as slow. Default `5`.
	.snapshotFormat SnapshotFormatOptions? -- Pretty-format options controlling how snapshots are serialized.
	.snapshotSerializers ({ string } | ((below: { string }) -> { string }))? -- DataModel paths to custom snapshot serializer modules.
	.testEnvironment string? -- Test environment used to run the tests.
	.testEnvironmentOptions ({ [string]: unknown } | string)? -- Options forwarded to the test environment.
	.testFailureExitCode string? -- Process exit code used when tests fail.
	.testMatch ({ string } | ((below: { string }) -> { string }))? -- Glob patterns Jest uses to detect test files.
	.testNamePattern string? -- Run only tests whose full name matches this regex.
	.testPathIgnorePatterns ({ string } | ((below: { string }) -> { string }))? -- Regex patterns of test file paths to skip. Joins the default list. Use a function to remove a default item.
	.testPathPattern string? -- Run only test files whose path matches this regex.
	.testRegex (string | { string })? -- Regex pattern(s) Jest uses to detect test files.
	.testTimeout number? -- Default per-test timeout in milliseconds. Default `5000`.
	.timers string? -- Fake-timers mode (e.g. `"real"`, `"fake"`).
	.typecheck TypecheckConfig? -- Host-only Type Test config.
	.updateSnapshot boolean? -- Update stored snapshots to match current output.
	.verbose boolean? -- Report each individual test result. Default `false`.

	Jest-passthrough keys valid only at root `test:` (not per-project).
]=]
export type GlobalTestConfig = {
	all: boolean?,
	automock: boolean?,
	bail: (number | boolean)?,
	changedSince: string?,
	ci: boolean?,
	clearCache: boolean?,
	clearMocks: boolean?,
	collectCoverage: boolean?,
	collectCoverageFrom: ({ string } | ((below: { string }) -> { string }))?,
	coverage: boolean?,
	coverageCopyIgnorePatterns: ({ string } | ((below: { string }) -> { string }))?,
	coverageDirectory: string?,
	coverageOwnership: {
		complete: boolean,
		files: {
			{
				origin: "generated",
				path: string,
				sha256: string,
				source: {
					path: string,
					sha256: string,
					[string]: never,
				},
				sourceMap: {
					path: string,
					sha256: string,
					[string]: never,
				},
				[string]: unknown,
			} | {
				origin: "native",
				path: string,
				[string]: never,
			}
		} | ((
			below: {
				{
					origin: "generated",
					path: string,
					sha256: string,
					source: {
						path: string,
						sha256: string,
						[string]: never,
					},
					sourceMap: {
						path: string,
						sha256: string,
						[string]: never,
					},
					[string]: unknown,
				} | {
					origin: "native",
					path: string,
					[string]: never,
				}
			}
		) -> {
			{
				origin: "generated",
				path: string,
				sha256: string,
				source: {
					path: string,
					sha256: string,
					[string]: never,
				},
				sourceMap: {
					path: string,
					sha256: string,
					[string]: never,
				},
				[string]: unknown,
			} | {
				origin: "native",
				path: string,
				[string]: never,
			}
		}),
		issues: ({
			{
				path: string,
				reason: string,
				[string]: never,
			}
		} | ((
			below: {
				{
					path: string,
					reason: string,
					[string]: never,
				}
			}
		) -> {
			{
				path: string,
				reason: string,
				[string]: never,
			}
		}))?,
		[string]: never,
	}?,
	coveragePathIgnorePatterns: ({ string } | ((below: { string }) -> { string }))?,
	coverageReporters: (
		{ CoverageReporter } | ((below: { CoverageReporter }) -> { CoverageReporter })
	)?,
	coverageThreshold: CoverageThreshold?,
	debug: boolean?,
	displayName: (string | DisplayName)?,
	env: string?,
	exclude: ({ string } | ((below: { string }) -> { string }))?,
	expand: boolean?,
	globals: string?,
	include: ({ string } | ((below: { string }) -> { string }))?,
	injectGlobals: boolean?,
	maxWorkers: (number | string)?,
	mockDataModel: boolean?,
	noStackTrace: boolean?,
	outDir: string?,
	passWithNoTests: boolean?,
	preset: string?,
	projects: ({ string | InlineProjectConfig } | (
		(below: { string | InlineProjectConfig }) -> { string | InlineProjectConfig }
	))?,
	projectTimeout: number?,
	reporters: ({ string } | ((below: { string }) -> { string }))?,
	resetMocks: boolean?,
	resetModules: boolean?,
	restoreMocks: boolean?,
	roots: ({ string } | ((below: { string }) -> { string }))?,
	runInBand: boolean?,
	selectProjects: ({ string } | ((below: { string }) -> { string }))?,
	setupFiles: ({ string } | ((below: { string }) -> { string }))?,
	setupFilesAfterEnv: ({ string } | ((below: { string }) -> { string }))?,
	showConfig: boolean?,
	silent: boolean?,
	slowTestThreshold: number?,
	snapshotFormat: SnapshotFormatOptions?,
	snapshotSerializers: ({ string } | ((below: { string }) -> { string }))?,
	testEnvironment: string?,
	testEnvironmentOptions: ({ [string]: unknown } | string)?,
	testFailureExitCode: string?,
	testMatch: ({ string } | ((below: { string }) -> { string }))?,
	testNamePattern: string?,
	testPathIgnorePatterns: ({ string } | ((below: { string }) -> { string }))?,
	testPathPattern: string?,
	testRegex: (string | { string })?,
	testTimeout: number?,
	timers: string?,
	typecheck: TypecheckConfig?,
	updateSnapshot: boolean?,
	verbose: boolean?,
	[string]: never,
}

--[=[
	@interface WorkspaceConfig
	@within JestRobloxConfig
	.exclude ({ string } | ((below: { string }) -> { string }))? -- Package directory globs a run skips unless `--packages` names them.
	.gameOutput true? -- Emit one Per-package Game Output file per package and project.
	.outputFile true? -- Emit one per-package result file per package and project.
	.packages ({ string } | ((below: { string }) -> { string }))? -- Globs selecting package directories. Requires `root`.
	.root string? -- Workspace root, relative to the declaring file. Requires `packages`.

	Workspace-only knobs. Ignored outside `--workspace` mode.
]=]
export type WorkspaceConfig = {
	exclude: ({ string } | ((below: { string }) -> { string }))?,
	gameOutput: true?,
	outputFile: true?,
	packages: ({ string } | ((below: { string }) -> { string }))?,
	root: string?,
	[string]: never,
}

--[=[
	@interface Config
	@within JestRobloxConfig
	.backend Backend? -- Execution backend. Default `"auto"`.
	.bootProbeTimeout number? -- Boot probe budget in ms. Default `90000`; `0` skips the probe.
	.color boolean? -- Force ANSI colour in output. Default `true`.
	.coverageCache boolean? -- Reuse the instrumented coverage place between runs. Default `true`.
	.extends (string | { string })? -- Config files to inherit from, relative to this file.
	.forceRerunTriggers ({ string } | ((below: { string }) -> { string }))? -- Globs relative to the workspace root. A Partial Run (`related` or `--changed`) runs every test when a changed file matches one. Default: the npm, pnpm, yarn, bun, Wally and pesde lockfiles.
	.formatters ({ FormatterEntry } | ((below: { FormatterEntry }) -> { FormatterEntry }))? -- Output formatters. Default `["default"]`.
	.gameOutput (string | true)? -- Where to write Game Output; `true` = `game-output.log`.
	.hiddenDesktop boolean? -- Run the `"studio-cli"` Studio hidden. Default `true` on Windows/macOS.
	.jestPatches boolean? -- Apply the Jest Patches, fixes and speed-ups for Jest that wait for an upstream release, to the staged place. Default `false`.
	.jestPath string? -- DataModel path to the Jest module. Auto-detected by default.
	.luauRoots ({ string } | ((below: { string }) -> { string }))? -- Compiled-Luau directories to instrument for coverage.
	.outputFile (string | true)? -- Where to write the Jest result JSON; `true` = `jest-output.log`.
	.parallel (number | "auto")? -- Number of places to shard the run across, or `"auto"`.
	.placeFile string? -- Path to the `.rbxl` place uploaded and run. Default `"./game.rbxl"`.
	.placeId string? -- Open Cloud place id to publish/run against.
	.pluginsDirectory string? -- Absolute Studio plugins folder path; also `JEST_ROBLOX_PLUGINS_DIR`.
	.port number? -- WebSocket port for the Studio backend. Default `3001`.
	.rEnginePath string? -- The r-engine executable. Default `"r-engine"` on `PATH`.
	.rojoProject string? -- Path to the Rojo project file. Auto-detected when unset.
	.rootDir string? -- Base directory for relative paths, relative to the config file.
	.showLuau boolean? -- Include the translated Luau line in error output. Default `true`.
	.sourceMap boolean? -- Map Luau stack traces back to TypeScript source. Default `true`.
	.studioHost ("auto" | "off")? -- Start the `"studio-cli"` Studio through `jest-roblox studio-host` when the run is in Windows session 0. Such a run fails when no host listens. Default `"auto"`.
	.studioPath string? -- Roblox Studio executable for the `"studio-cli"` and `"studio-mcp"` backends.
	.test GlobalTestConfig? -- The Jest options block.
	.timeout number? -- Deadline in ms Roblox is given to run the script. Default `300000`.
	.universeId string? -- Open Cloud universe id that owns the place.
	.uploadCache boolean? -- Skip the upload when the place is already uploaded. Default `true`.
	.workers { isolate: boolean?, max: (number | string | "auto")?, [string]: never }? -- Worker count and file isolation for local emulator backends.
	.workspace WorkspaceConfig? -- Workspace-mode knobs. Ignored outside `--workspace`.

	Root-level config: runner keys plus the `test:` block.
]=]
export type Config = {
	backend: Backend?,
	bootProbeTimeout: number?,
	color: boolean?,
	coverageCache: boolean?,
	extends: (string | { string })?,
	forceRerunTriggers: ({ string } | ((below: { string }) -> { string }))?,
	formatters: ({ FormatterEntry } | ((below: { FormatterEntry }) -> { FormatterEntry }))?,
	gameOutput: (string | true)?,
	hiddenDesktop: boolean?,
	jestPatches: boolean?,
	jestPath: string?,
	luauRoots: ({ string } | ((below: { string }) -> { string }))?,
	outputFile: (string | true)?,
	parallel: (number | "auto")?,
	placeFile: string?,
	placeId: string?,
	pluginsDirectory: string?,
	port: number?,
	rEnginePath: string?,
	rojoProject: string?,
	rootDir: string?,
	showLuau: boolean?,
	sourceMap: boolean?,
	studioHost: ("auto" | "off")?,
	studioPath: string?,
	test: GlobalTestConfig?,
	timeout: number?,
	universeId: string?,
	uploadCache: boolean?,
	workers: {
		isolate: boolean?,
		max: (number | string | "auto")?,
		[string]: never,
	}?,
	workspace: WorkspaceConfig?,
	[string]: never,
}

--[=[
	@function defineConfig
	@within JestRobloxConfig
	@param config Config -- A config.
	@return Config -- The same value, unchanged.

	Types a config file's settings and returns them unchanged.
]=]
local function defineConfig(config: Config): Config
	return config
end

return {
	defineConfig = defineConfig,
}
