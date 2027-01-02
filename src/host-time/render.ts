import { formatDuration, type Styles } from "../terminal/palette.ts";
import type { JestResult, TestFileResult } from "../types/jest-result-types.ts";
import type { TimingResult } from "../types/timing-types.ts";
import { measureRunPhases } from "./duration-breakdown.ts";

export interface DurationLineOptions {
	result: JestResult;
	styles: Styles;
	timing: TimingResult;
}

export function hostDisplayMs(entry: { hostMs?: number | undefined }): number | undefined {
	return entry.hostMs === undefined ? undefined : Math.round(entry.hostMs);
}

export function formatDurationLine({ result, styles, timing }: DurationLineOptions): string {
	const parts = measureRunPhases(timing, result).map(({ label, ms }) => `${label} ${ms}ms`);
	const breakdown = styles.dim(`(${parts.join(", ")})`);
	return `${styles.dim("   Duration")}  ${timing.totalMs}ms ${breakdown}`;
}

export function formatHostSuffix(file: TestFileResult, styles: Styles): string {
	const hostMs = hostDisplayMs(file);
	return hostMs === undefined ? "" : `${styles.dim(" -")}${formatDuration(hostMs, styles)}`;
}
