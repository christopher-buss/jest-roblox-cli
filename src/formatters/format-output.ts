import * as path from "node:path";

import { selectTerminalFormatter } from "../config/formatters/formatter-selection.ts";
import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { SourceMapper } from "../source-mapper/index.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import type { TimingResult } from "../types/timing-types.ts";
import { formatAgent } from "./agent/agent.ts";
import { toFormatOptions } from "./format-options.ts";
import { formatResult } from "./formatter.ts";
import { formatJson } from "./json.ts";
import type { FormatOptions } from "./shared.ts";

export interface FormatOutputOptions {
	config: Pick<
		ResolvedConfig,
		| "collectCoverage"
		| "color"
		| "formatters"
		| "gameOutput"
		| "outputFile"
		| "rootDir"
		| "showLuau"
		| "silent"
		| "slowTestThreshold"
		| "verbose"
	>;
	result: JestResult;
	snapshotWriteFailures?: number | undefined;
	sourceMapper?: SourceMapper | undefined;
	timing: TimingResult;
	version: string;
}

interface ResolvedOutputPaths {
	gameOutput: string | undefined;
	outputFile: string | undefined;
}

export function formatExecuteOutput(options: FormatOutputOptions): string {
	const { config, result, sourceMapper, timing } = options;
	if (config.silent) {
		return "";
	}

	const paths = resolveOutputPaths(config);

	const formatter = selectTerminalFormatter(config);

	if (formatter.name === "agent") {
		return formatAgent(result, {
			gameOutput: paths.gameOutput,
			maxFailures: formatter.maxFailures,
			outputFile: paths.outputFile,
			rootDir: config.rootDir,
			sourceMapper,
		});
	}

	if (formatter.name === "json") {
		return formatJson(result, { rootDir: config.rootDir, timing });
	}

	return formatResult({ options: buildResultOptions(options, paths), result, timing });
}

function resolveOutputPaths(config: FormatOutputOptions["config"]): ResolvedOutputPaths {
	return {
		gameOutput: config.gameOutput !== undefined ? path.resolve(config.gameOutput) : undefined,
		outputFile: config.outputFile !== undefined ? path.resolve(config.outputFile) : undefined,
	};
}

function buildResultOptions(
	{ config, snapshotWriteFailures, sourceMapper, version }: FormatOutputOptions,
	paths: ResolvedOutputPaths,
): FormatOptions {
	return {
		...toFormatOptions(config, version),
		gameOutput: paths.gameOutput,
		outputFile: paths.outputFile,
		snapshotWriteFailures,
		sourceMapper,
	};
}
