import * as path from "node:path";

import { collectProjectRoots } from "../../config/projects/filter-projects-by-files.ts";
import { pickCoverageSettings } from "../../config/resolved/coverage-settings.ts";
import type { CliOptions, ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type { CoverageManifest } from "../../coverage-data/manifest/manifest.ts";
import { mergeRawCoverage } from "../../coverage-data/raw/merge-raw-coverage.ts";
import type { RawCoverageData } from "../../coverage-data/raw/raw-coverage.ts";
import {
	type CoverageDisplayPredicate,
	positionalFileFilter,
	projectRootFilter,
	sourceTwinFilter,
} from "../../coverage-report/agent-table-filter.ts";
import { normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";
import { toCoverageUnit } from "../../results/coverage-unit.ts";
import { isFilteredRun } from "../../results/filtered-run.ts";
import { toOutputSettings } from "../../results/output-settings.ts";
import type {
	OutputSettings,
	ProjectResult,
	RunCoverage,
	RunResult,
} from "../../results/run-result-types.ts";
import type { TypecheckPassOutcome } from "../../typecheck/typecheck-groups.ts";
import type { RunDiscovery, TestPlan } from "../pipeline/run-plan.ts";
import type { StagedRun } from "../pipeline/staging.ts";
import type { RunSeams } from "../seams.ts";

export interface MultiRunResultInput {
	cli: CliOptions;
	discovery: RunDiscovery;
	outcome: ExecutionOutcome;
	plan: TestPlan;
	seams: CoverageSeams;
	staged: StagedRun;
}

interface ExecutionOutcome {
	placeBuildMs: number;
	projectResults: Array<ProjectResult>;
	typecheck: TypecheckPassOutcome;
}

type CoverageSeams = Pick<RunSeams, "mapCoverage">;

export function buildMultiRunResult({
	cli,
	discovery,
	outcome,
	plan,
	seams,
	staged,
}: MultiRunResultInput): RunResult {
	const { rootConfig } = discovery;
	const coverage = resolveProjectCoverage(
		coverageInputs({ discovery, outcome, rootConfig, seams, staged }),
	);

	return {
		affected: plan.affected,
		coverage,
		coverageArtifacts: staged.coverageArtifacts,
		coverageChangedFiles: discovery.partialRun?.files,
		coverageDisplayFilter: buildMultiDisplayFilter({ cli, discovery, plan }),
		coverageMs: staged.coverageMs,
		filteredRun: isFilteredRun({
			files: cli.files,
			project: cli.project,
			testNamePattern: rootConfig.testNamePattern,
			testPathPattern: rootConfig.testPathPattern,
		}),
		output: resolveProjectOutput(rootConfig, coverage),
		projectResults: outcome.projectResults,
		stagingMs: staged.stagingMs + outcome.placeBuildMs,
		typecheckResult: outcome.typecheck.result,
	};
}

function resolveProjectOutput(
	rootConfig: ResolvedConfig,
	coverage: RunCoverage | undefined,
): OutputSettings {
	return toOutputSettings(rootConfig, {
		coverage,
		perUnitGameOutput: false,
		perUnitOutputFile: false,
		rootDir: rootConfig.rootDir,
	});
}

function resolveProjectCoverage({
	changedFiles,
	collectCoverageFrom,
	coverageData,
	manifest,
	rootConfig,
	seams,
}: {
	changedFiles: ReadonlyArray<string> | undefined;
	collectCoverageFrom: Array<string> | undefined;
	coverageData: RawCoverageData | undefined;
	manifest: CoverageManifest | undefined;
	rootConfig: ResolvedConfig;
	seams: CoverageSeams;
}): RunCoverage | undefined {
	if (!rootConfig.collectCoverage) {
		return undefined;
	}

	return toCoverageUnit({
		changedFiles,
		coverageData,
		manifest,
		mapCoverage: seams.mapCoverage,
		settings: {
			collectCoverageFrom,
			coverageDirectory: path.resolve(rootConfig.rootDir, rootConfig.coverageDirectory),
			coveragePathIgnorePatterns: rootConfig.coveragePathIgnorePatterns,
			coverageReporters: rootConfig.coverageReporters,
			coverageThreshold: rootConfig.coverageThreshold,
			rootDir: rootConfig.rootDir,
		},
	});
}

function buildMultiDisplayFilter({
	cli: { files: cliFiles, project: projectNames },
	discovery: {
		fileBase,
		projects,
		rootConfig: { rootDir, testPathPattern },
	},
	plan: { matchedRuntimeFiles },
}: Pick<MultiRunResultInput, "cli" | "discovery" | "plan">): CoverageDisplayPredicate | undefined {
	if (cliFiles !== undefined && cliFiles.length > 0) {
		return positionalFileFilter(cliFiles, fileBase);
	}

	if (testPathPattern !== undefined) {
		return sourceTwinFilter(matchedRuntimeFiles, rootDir);
	}

	if (projectNames === undefined || projectNames.length === 0) {
		return undefined;
	}

	const posixRootDirectory = normalizeWindowsPath(rootDir);
	const roots = projects.flatMap((project) => collectProjectRoots(project, posixRootDirectory));
	return roots.length > 0 ? projectRootFilter(roots) : undefined;
}

function coverageInputs({
	discovery,
	outcome,
	rootConfig,
	seams,
	staged,
}: Pick<MultiRunResultInput, "discovery" | "outcome" | "seams" | "staged"> & {
	rootConfig: ResolvedConfig;
}): Parameters<typeof resolveProjectCoverage>[0] {
	return {
		changedFiles: discovery.partialRun?.files,
		collectCoverageFrom: pickCoverageSettings(rootConfig).collectCoverageFrom,
		coverageData: outcome.projectResults.reduce<RawCoverageData | undefined>(
			(merged, entry) => mergeRawCoverage(merged, entry.result.coverageData),
			undefined,
		),
		manifest: staged.coverageManifest,
		rootConfig,
		seams,
	};
}
