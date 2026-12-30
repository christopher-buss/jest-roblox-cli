export type {
	BackendName,
	BuildFileEvidence,
	Config,
	CoverageFileOwnership,
	CoverageOwnership,
	CoverageReporter,
	DisplayName,
	GeneratedFileOwnership,
	GlobalTestConfig,
	InlineProjectConfig,
	NativeFileOwnership,
	OwnershipIssue,
	ProjectConfigFile,
	ProjectEntry,
	ProjectTestConfig,
	SharedTestConfig,
	SnapshotFormatOptions,
	WorkspaceConfig,
} from "./config/config-types.ts";
export { type ConfigInput, defineConfig, defineProject } from "./config/define-config.ts";
export type {
	AgentFormatterOptions,
	FormatterEntry,
	FormatterName,
	GitHubActionsFormatterOptions,
} from "./config/formatters/formatter-selection.ts";
export { mergeConfig } from "./config/merge/merge-config.ts";
export type { CliOptions, ResolvedConfig } from "./config/resolved/resolved-config.ts";
// oxlint-disable-next-line oxc/no-barrel-file -- the package root export re-exports its public API
export * from "./coverage-data/artifacts.ts";
export type { RawCoverageData, RawFileCoverage } from "./coverage-data/raw/raw-coverage.ts";
export { type GapTally, withoutJestFeatureProbes } from "./gaps/gaps.ts";
export {
	AuthoredCoverageError,
	type AuthoredCoverageIssue,
} from "./instrument/authored/authored-coverage-error.ts";
export { CoverageOwnershipError } from "./instrument/file-origin.ts";
export type { ProjectResult, RunResult } from "./results/run-result-types.ts";
export { defaultStudioHostTokenFile } from "./studio-host/protocol.ts";
export type {
	JestResult,
	TestCaseResult,
	TestFileResult,
	TestStatus,
} from "./types/jest-result-types.ts";
