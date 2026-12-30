import * as path from "node:path";
import process from "node:process";

import {
	findGitHubActionsOptions,
	usesAgentFormatter,
} from "../config/formatters/formatter-selection.ts";
import type { ExecuteResult } from "../executor/executor-types.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { WORK_DIRECTORY } from "../file-system/work-directory.ts";
import {
	formatAnnotations,
	formatJobSummary,
	resolveGitHubActions,
} from "../formatters/github-actions.ts";
import { formatJson, writeJsonFileAsync } from "../formatters/json.ts";
import type { PackageGameOutput } from "../game-output/game-output.ts";
import {
	buildBatchGameOutput,
	buildGroupedGameOutput,
	countGroupedEntries,
	formatGameOutputNotice,
	parseGameOutput,
	writeGameOutput,
	writeGroupedGameOutput,
} from "../game-output/game-output.ts";
import type {
	OutputSettings,
	PreDispatchTiming,
	ProjectResult,
	SinkUnit,
	UnitTypecheckResult,
} from "../results/run-result-types.ts";
import type { SourceMapper } from "../source-mapper/index.ts";
import { mergeResults } from "../types/jest-result-merge.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import type { TimingResult } from "../types/timing-types.ts";
import { addPreDispatchTiming } from "./run-timing.ts";

const PER_UNIT_OUTPUT_DIRECTORY = path.join(WORK_DIRECTORY, "output");
const FILESYSTEM_UNSAFE = /[^\w@.-]+/g;

export interface RunSinks extends PreDispatchTiming {
	fileSystem: FileSystem;
	mergedResult: JestResult;
	projectResults: Array<ProjectResult>;
	runtime: ExecuteResult | undefined;
	settings: OutputSettings;
	typecheckUnits: Array<UnitTypecheckResult>;
}

interface UnitResult extends SinkUnit {
	result: JestResult;
	timing: TimingResult | undefined;
}

export async function writeRunSinksAsync(sinks: RunSinks): Promise<void> {
	const { fileSystem, settings } = sinks;
	if (settings.outputFile !== undefined) {
		await writeJsonFileAsync({
			filePath: settings.outputFile,
			fileSystem,
			result: sinks.mergedResult,
			rootDir: settings.rootDir,
			timing:
				sinks.runtime === undefined
					? undefined
					: addPreDispatchTiming(sinks.runtime.timing, sinks),
		});
	}

	if (settings.perUnitOutputFile) {
		writePerUnitResultFiles(sinks);
	}

	if (sinks.runtime !== undefined) {
		writeGameOutputSinks(sinks);
	}

	runGitHubActionsFormatter({
		fileSystem,
		result: sinks.mergedResult,
		settings,
		sourceMapper: sinks.runtime?.sourceMapper,
	});
}

function runGitHubActionsFormatter({
	fileSystem,
	result,
	settings,
	sourceMapper,
}: {
	fileSystem: FileSystem;
	result: JestResult;
	settings: OutputSettings;
	sourceMapper: SourceMapper | undefined;
}): void {
	const userOptions = findGitHubActionsOptions(settings.formatters);
	if (userOptions === undefined) {
		return;
	}

	const {
		annotations: shouldAnnotate,
		context,
		jobSummaryPath,
	} = resolveGitHubActions({
		sourceMapper,
		userOptions,
	});

	if (shouldAnnotate) {
		const commands = formatAnnotations(result, context);
		if (commands !== "") {
			process.stderr.write(`${commands}\n`);
		}
	}

	if (jobSummaryPath !== undefined) {
		fileSystem.appendFileSync(jobSummaryPath, formatJobSummary(result, context));
	}
}

function sanitizePathSegment(segment: string): string {
	return segment.replace(FILESYSTEM_UNSAFE, "-");
}

function perUnitPath(
	unit: SinkUnit,
	{ rootDir, suffix }: { rootDir: string; suffix: string },
): string {
	const filename = `${sanitizePathSegment(unit.pkg)}--${sanitizePathSegment(unit.project)}${suffix}`;
	return path.join(rootDir, PER_UNIT_OUTPUT_DIRECTORY, filename);
}

function unitKey({ pkg, project }: SinkUnit): string {
	return JSON.stringify([pkg, project]);
}

function collectUnitResults(
	projectResults: Array<ProjectResult>,
	typecheckUnits: Array<UnitTypecheckResult>,
): Array<UnitResult> {
	const byKey = new Map<string, UnitResult>();
	for (const { result, unit } of projectResults) {
		if (unit !== undefined) {
			byKey.set(unitKey(unit), { ...unit, result: result.result, timing: result.timing });
		}
	}

	for (const unit of typecheckUnits) {
		const key = unitKey(unit);
		const runtimeUnit = byKey.get(key);
		byKey.set(key, {
			pkg: unit.pkg,
			project: unit.project,
			result: mergeResults(unit.result, runtimeUnit?.result),
			timing: runtimeUnit?.timing,
		});
	}

	return [...byKey.values()];
}

function writePerUnitResultFiles({
	fileSystem,
	projectResults,
	settings: { rootDir },
	typecheckUnits,
}: RunSinks): void {
	fileSystem.mkdirSync(path.join(rootDir, PER_UNIT_OUTPUT_DIRECTORY), { recursive: true });
	for (const entry of collectUnitResults(projectResults, typecheckUnits)) {
		fileSystem.writeFileSync(
			perUnitPath(entry, { rootDir, suffix: ".jest-output.log" }),
			formatJson(entry.result, { rootDir, timing: entry.timing }),
			"utf8",
		);
	}
}

function buildAggregatedGroups(projectResults: Array<ProjectResult>): Array<PackageGameOutput> {
	const batched = projectResults.find((entry) => entry.result.gameOutputScope === "batch");
	if (batched !== undefined) {
		return buildBatchGameOutput(batched.result.gameOutput);
	}

	return buildGroupedGameOutput(
		projectResults.map(({ displayName, result, unit }) => {
			return unit === undefined
				? { project: displayName, raw: result.gameOutput }
				: { package: unit.pkg, project: unit.project, raw: result.gameOutput };
		}),
	);
}

function writeAggregatedGameOutput(
	{ fileSystem, projectResults }: RunSinks,
	filePath: string,
): string {
	const groups = buildAggregatedGroups(projectResults);
	writeGroupedGameOutput({ filePath, fileSystem, groups });
	return formatGameOutputNotice(filePath, countGroupedEntries(groups));
}

function writePerUnitGameOutput({ fileSystem, projectResults, settings }: RunSinks): Array<string> {
	return projectResults.flatMap(({ result, unit }) => {
		if (unit === undefined) {
			return [];
		}

		const filePath = perUnitPath(unit, {
			rootDir: settings.rootDir,
			suffix: ".game-output.log",
		});
		const entries = parseGameOutput(result.gameOutput);
		writeGameOutput({ entries, filePath, fileSystem });
		const notice = formatGameOutputNotice(filePath, entries.length);
		return notice === "" ? [] : [notice];
	});
}

function writeGameOutputSinks(sinks: RunSinks): void {
	const { mergedResult, settings } = sinks;
	const aggregateNotice =
		settings.gameOutput === undefined
			? undefined
			: writeAggregatedGameOutput(sinks, settings.gameOutput);
	const perUnitNotices = settings.perUnitGameOutput ? writePerUnitGameOutput(sinks) : undefined;

	if (settings.silent) {
		return;
	}

	if (
		perUnitNotices !== undefined &&
		(aggregateNotice === undefined || usesAgentFormatter(settings))
	) {
		for (const notice of perUnitNotices) {
			console.error(notice);
		}
	} else if (aggregateNotice !== undefined && aggregateNotice !== "" && mergedResult.success) {
		console.error(aggregateNotice);
	}
}
