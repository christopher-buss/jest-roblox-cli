import { formatDuration, type Styles } from "../terminal/palette.ts";
import type { JestResult, TestFileResult } from "../types/jest-result-types.ts";
import type { TimingResult } from "../types/timing-types.ts";
import { buildDurationBreakdown } from "./duration-breakdown.ts";
import { sumFileHostMs } from "./work-item.ts";

export interface HostDurationOptions {
	result: JestResult;
	styles: Styles;
	timing: TimingResult;
}

export function hostDisplayMs(entry: { hostMs?: number | undefined }): number | undefined {
	return entry.hostMs === undefined ? undefined : Math.round(entry.hostMs);
}

export function formatHostDurationLine({
	result,
	styles,
	timing,
}: HostDurationOptions): string | undefined {
	const hostMs = sumFileHostMs(result.testResults);
	if (hostMs === undefined) {
		return undefined;
	}

	const parts = buildDurationBreakdown(
		{ ...timing, filesMs: hostMs },
		{
			residual: "startup",
			work: "files",
		},
	);
	const breakdown = styles.dim(`(${parts.join(", ")})`);
	return `${styles.dim("   Duration")}  ${timing.totalMs}ms ${breakdown}`;
}

export function formatHostSuffix(file: TestFileResult, styles: Styles): string {
	const hostMs = hostDisplayMs(file);
	return hostMs === undefined ? "" : `${styles.dim(" -")}${formatDuration(hostMs, styles)}`;
}
