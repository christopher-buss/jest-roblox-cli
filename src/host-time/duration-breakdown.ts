import type { TimingResult } from "../types/timing-types.ts";

export interface WindowPhases {
	residual: string;
	work: string;
	workMs: number;
}

export function buildDurationBreakdown(timing: TimingResult, window: WindowPhases): Array<string> {
	const setupMs = timing.setupMs ?? 0;
	const residualMs = Math.max(0, timing.executionMs - window.workMs - setupMs);
	const uploadMs = timing.uploadMs ?? 0;
	const coverageMs = timing.coverageMs ?? 0;
	const stagingMs = timing.stagingMs ?? 0;
	const outsideExecutionMs = uploadMs + coverageMs + stagingMs;
	const cliMs = Math.max(0, timing.totalMs - timing.executionMs - outsideExecutionMs);
	const parts: Array<string> = [];

	if (timing.uploadMs !== undefined) {
		parts.push(`upload ${timing.uploadMs}ms`);
	}

	parts.push(`${window.residual} ${residualMs}ms`);

	if (setupMs > 0) {
		parts.push(`setup ${setupMs}ms`);
	}

	parts.push(`${window.work} ${window.workMs}ms`, `cli ${cliMs}ms`);

	if (stagingMs > 0) {
		parts.push(`staging ${stagingMs}ms`);
	}

	if (coverageMs > 0) {
		parts.push(`coverage ${coverageMs}ms`);
	}

	return parts;
}
