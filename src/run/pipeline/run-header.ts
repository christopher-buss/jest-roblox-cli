import process from "node:process";

import type { FormatterEntry } from "../../config/formatters/formatter-selection.ts";
import { isDefaultHumanFormatter } from "../../config/formatters/formatter-selection.ts";
import { formatRunHeader } from "../../formatters/summary/summary.ts";
import type { RunProgress } from "../../progress/run-progress.ts";
import { createStyles } from "../../terminal/palette.ts";

export interface RunHeaderInput {
	collectCoverage?: boolean | undefined;
	color: boolean;
	formatters: Array<FormatterEntry> | undefined;
	progress: RunProgress;
	rootDir: string;
	silent: boolean | undefined;
	verbose: boolean | undefined;
	version: string;
}

export function emitRunHeader(input: RunHeaderInput): void {
	if (!isDefaultHumanFormatter(input)) {
		return;
	}

	process.stdout.write(
		formatRunHeader(
			{
				collectCoverage: input.collectCoverage,
				rootDir: input.rootDir,
				version: input.version,
			},
			createStyles(input.color),
		),
	);
	input.progress.reveal({ color: input.color });
}
