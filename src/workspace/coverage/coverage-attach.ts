import assert from "node:assert/strict";
import * as path from "node:path";
import process from "node:process";

import type { CoverageManifest } from "../../coverage-data/manifest/manifest.ts";
import type { ExecuteResult } from "../../executor/executor-types.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { CoverageUnitSettings } from "../../results/coverage-unit.ts";
import type {
	prepareWorkspaceCoverage,
	WorkspacePackageCoverage,
} from "../../shadow/workspace-prepare.ts";
import type { TimedPhase, TimingCollector } from "../../timing/orchestration-collector.ts";
import { PREPARE_COVERAGE_SPAN } from "../../timing/span-names.ts";
import type { LoadedPackage } from "../packages/loader.ts";
import type { PackageContext } from "../project-contexts.ts";
import type { PendingEntry } from "../stages/test-selection.ts";
import { buildWorkspaceCoveragePlan } from "./coverage-plan.ts";

export type PrepareCoverage = typeof prepareWorkspaceCoverage;

export interface WorkspaceProjectResult {
	coverageManifest?: CoverageManifest | undefined;
	coverageSettings?: CoverageUnitSettings | undefined;
	displayColor?: string | undefined;
	displayName: string;
	pkg: string;
	result: ExecuteResult;
	rootDir?: string | undefined;
}

export function prepareWorkspaceCoverageMap({
	cacheDirectory,
	contexts,
	fileSystem,
	loaded,
	pending,
	prepareCoverage,
	timing,
}: {
	cacheDirectory: string;
	contexts: Array<PackageContext>;
	fileSystem: FileSystem;
	loaded: Array<LoadedPackage>;
	pending: Array<PendingEntry>;
	prepareCoverage: PrepareCoverage;
	timing: TimingCollector;
}): TimedPhase<Map<string, WorkspacePackageCoverage>> {
	warnUnenforceableThresholds(contexts);
	const { packages } = buildWorkspaceCoveragePlan({ contexts, loaded, pending });
	if (packages.length === 0) {
		return { elapsedMs: 0, value: new Map<string, WorkspacePackageCoverage>() };
	}

	return timing.profileTimed(PREPARE_COVERAGE_SPAN, () => {
		return buildCoverageMap(prepareCoverage({ cacheDirectory, fileSystem, packages, timing }));
	});
}

export function attachCoverageManifests({
	coverageByPackage,
	pending,
	results,
}: {
	readonly coverageByPackage: Map<string, WorkspacePackageCoverage>;
	readonly pending: Array<PendingEntry>;
	readonly results: Array<ExecuteResult & { jobIndex: number }>;
}): Array<WorkspaceProjectResult> {
	return results.map(({ jobIndex, ...result }) => {
		const pendingEntry = pending[jobIndex];
		assert(pendingEntry !== undefined, "every result names a pending entry");
		const { job, project } = pendingEntry;
		const coverage = coverageByPackage.get(job.pkg);
		const projectResult = {
			coverageManifest: coverage?.manifest,
			displayColor: project.displayColor,
			displayName: project.displayName,
			pkg: job.pkg,
			result,
			rootDir: job.config.rootDir,
		};
		return coverage === undefined
			? projectResult
			: {
					...projectResult,
					coverageSettings: readCoverageSettings(pendingEntry, coverage),
				};
	});
}

function warnUnenforceableThresholds(contexts: Array<PackageContext>): void {
	for (const ctx of contexts) {
		if (ctx.pkgConfig.coverageThreshold !== undefined && !ctx.pkgConfig.collectCoverage) {
			process.stderr.write(
				`jest-roblox: ${ctx.info.name} declares coverageThreshold but not collectCoverage; the threshold is not enforced\n`,
			);
		}
	}
}

function buildCoverageMap(
	entries: Array<WorkspacePackageCoverage>,
): Map<string, WorkspacePackageCoverage> {
	const map = new Map<string, WorkspacePackageCoverage>();
	for (const entry of entries) {
		map.set(entry.pkg, entry);
	}

	return map;
}

function readCoverageSettings(
	{ job: { config } }: PendingEntry,
	coverage: WorkspacePackageCoverage,
): CoverageUnitSettings {
	return {
		collectCoverageFrom: config.collectCoverageFrom,
		coverageDirectory: path.resolve(config.rootDir, config.coverageDirectory),
		coveragePathIgnorePatterns: coverage.coveragePathIgnorePatterns,
		coverageReporters: config.coverageReporters,
		coverageThreshold: config.coverageThreshold,
		rootDir: coverage.rootDir,
	};
}
