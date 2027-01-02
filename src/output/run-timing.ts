import type { PreDispatchTiming } from "../results/run-result-types.ts";
import type { TimingResult } from "../types/timing-types.ts";

export function addPreDispatchTiming(
	timing: TimingResult,
	{ coverageMs, stagingMs }: PreDispatchTiming,
): TimingResult {
	return {
		...timing,
		coverageMs,
		stagingMs,
		totalMs: timing.totalMs + coverageMs + stagingMs,
	};
}
