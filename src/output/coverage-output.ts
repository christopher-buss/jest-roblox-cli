import process from "node:process";
import color from "tinyrainbow";

import { usesAgentFormatter } from "../config/formatters/formatter-selection.ts";
import type { CoverageDisplayPredicate } from "../coverage-report/agent-table-filter.ts";
import {
	checkThresholds,
	countHiddenIncompleteFiles,
	generateReports,
	printCoverageHeader,
} from "../coverage-report/reporter.ts";
import type {
	CoverageReportUnit,
	OutputSettings,
	RunCoverage,
} from "../results/run-result-types.ts";
import { plural } from "../terminal/plural.ts";

/** The coverage steps {@link processCoverage} runs, injectable for tests. */
export interface CoveragePipeline {
	/** Judges a universe against a coverage threshold. */
	checkThresholds: typeof checkThresholds;
	/** Counts the incomplete files a narrowed agent table leaves out. */
	countHiddenIncompleteFiles: typeof countHiddenIncompleteFiles;
	/** Writes the configured coverage reports. */
	generateReports: typeof generateReports;
}

type CoverageSettings = Pick<OutputSettings, "formatters" | "silent" | "verbose">;

interface ProcessCoverageOptions {
	agentTextFilter?: CoverageDisplayPredicate | undefined;
	areTestsPassed?: boolean | undefined;
	coverage: RunCoverage | undefined;
	isFilteredRun?: boolean | undefined;
	pipeline: CoveragePipeline;
	settings: CoverageSettings;
}

interface UnitReportOptions {
	agentTextFilter: CoverageDisplayPredicate | undefined;
	isAgentMode: boolean;
	pipeline: CoveragePipeline;
	settings: CoverageSettings;
}

const FILTERED_RUN_HINT =
	"Coverage thresholds apply to every file in the coverage report, but this run was filtered; pass --no-coverage on a filtered run.";

const AGENT_FILTERED_RUN_HINT =
	"The tests passed; only the coverage thresholds failed, because thresholds judge every file and this run was filtered. Do not rerun; add --no-coverage to the next filtered run.";

export const defaultCoveragePipeline: CoveragePipeline = {
	checkThresholds,
	countHiddenIncompleteFiles,
	generateReports,
};

export function processCoverage({
	agentTextFilter,
	areTestsPassed = false,
	coverage,
	isFilteredRun,
	pipeline,
	settings,
}: ProcessCoverageOptions): boolean {
	if (coverage === undefined) {
		return true;
	}

	if (coverage.notice !== undefined && !settings.silent) {
		process.stderr.write(`${coverage.notice}\n`);
	}

	const { units } = coverage;
	if (units.length === 0) {
		return true;
	}

	const isAgentMode = usesAgentFormatter(settings);
	if (!settings.silent) {
		printCoverageHeader(isAgentMode);
	}

	const isPassed = reportUnits(units, {
		agentTextFilter: isAgentMode ? agentTextFilter : undefined,
		isAgentMode,
		pipeline,
		settings,
	});

	if (!isPassed && isFilteredRun === true) {
		const hint = isAgentMode && areTestsPassed ? AGENT_FILTERED_RUN_HINT : FILTERED_RUN_HINT;
		process.stderr.write(`${hint}\n`);
	}

	return isPassed;
}

export function printFinalStatus(passed: boolean, cause?: string): void {
	const badge = passed
		? color.bgGreen(color.black(color.bold(" PASS ")))
		: color.bgRed(color.white(color.bold(" FAIL ")));
	const suffix = cause === undefined ? "" : ` ${cause}`;
	process.stdout.write(`${badge}${suffix}\n`);
}

function writeHiddenFileCount(count: number): void {
	if (count > 0) {
		process.stderr.write(
			`Not shown: ${String(count)} ${plural(count, "file")} below 100% outside this filter.\n`,
		);
	}
}

function writeUnitReports(
	unit: CoverageReportUnit,
	{ agentTextFilter, isAgentMode, pipeline, settings }: UnitReportOptions,
): void {
	if (unit.label !== undefined && !settings.silent) {
		process.stdout.write(`\n${unit.label}\n`);
	}

	pipeline.generateReports({
		agentMode: isAgentMode,
		agentTextFilter,
		coverageDirectory: unit.coverageDirectory,
		mapped: unit.universe,
		reporters: unit.reporters,
	});
}

function enforceUnitThreshold(
	unit: CoverageReportUnit,
	checkUnitThresholds: CoveragePipeline["checkThresholds"],
): boolean {
	if (unit.coverageThreshold === undefined) {
		return true;
	}

	const result = checkUnitThresholds({
		mapped: unit.universe,
		thresholds: unit.coverageThreshold,
	});
	if (result.passed) {
		return true;
	}

	const prefix = unit.label === undefined ? "" : `${unit.label} `;
	for (const failure of result.failures) {
		process.stderr.write(
			`Coverage threshold not met for ${prefix}${failure.metric}: ${failure.actual.toFixed(2)}% < ${String(failure.threshold)}%\n`,
		);
	}

	return false;
}

function reportUnit(unit: CoverageReportUnit, options: UnitReportOptions): boolean {
	const { agentTextFilter, pipeline } = options;
	writeUnitReports(unit, options);
	const isUnitPassed = enforceUnitThreshold(unit, pipeline.checkThresholds);
	if (!isUnitPassed && agentTextFilter !== undefined && unit.reporters.includes("text")) {
		writeHiddenFileCount(pipeline.countHiddenIncompleteFiles(unit.universe, agentTextFilter));
	}

	return isUnitPassed;
}

function reportUnits(
	units: ReadonlyArray<CoverageReportUnit>,
	options: UnitReportOptions,
): boolean {
	let isPassed = true;
	for (const unit of units) {
		isPassed = reportUnit(unit, options) && isPassed;
	}

	return isPassed;
}
