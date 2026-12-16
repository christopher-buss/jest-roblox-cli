import type { FileInterval, TimingResult, WorkItemTiming } from "../types/timing-types.ts";

export interface WindowPhases {
	residual: string;
	work: "files" | "tests";
}

type DurationTiming = Pick<WorkItemTiming, "filesMs"> & TimingResult;

export function buildDurationBreakdown(
	timing: DurationTiming,
	window: WindowPhases,
): Array<string> {
	const { setupMs, workMs } = splitExecution(timing, window);
	const executionMs = Math.round(timing.executionMs);
	const residualMs = Math.max(0, executionMs - workMs - setupMs);
	const uploadMs = Math.round(timing.uploadMs ?? 0);
	const coverageMs = Math.round(timing.coverageMs ?? 0);
	const stagingMs = Math.round(timing.stagingMs ?? 0);
	const outsideExecutionMs = uploadMs + coverageMs + stagingMs;
	const cliMs = Math.max(0, Math.round(timing.totalMs) - executionMs - outsideExecutionMs);
	const parts: Array<string> = [];

	if (timing.uploadMs !== undefined) {
		parts.push(`upload ${uploadMs}ms`);
	}

	parts.push(`${window.residual} ${residualMs}ms`);

	if (setupMs > 0) {
		parts.push(`setup ${setupMs}ms`);
	}

	parts.push(`${window.work} ${workMs}ms`, `cli ${cliMs}ms`);

	if (stagingMs > 0) {
		parts.push(`staging ${stagingMs}ms`);
	}

	if (coverageMs > 0) {
		parts.push(`coverage ${coverageMs}ms`);
	}

	return parts;
}

function measureFileWork(items: ReadonlyArray<WorkItemTiming>): number | undefined {
	const intervals: Array<FileInterval> = [];
	for (const { fileIntervals } of items) {
		if (fileIntervals === undefined) {
			return undefined;
		}

		for (const interval of fileIntervals) {
			intervals.push(interval);
		}
	}

	intervals.sort((left, right) => left.startMs - right.startMs);
	let workMs = 0;
	let endMs = 0;
	for (const interval of intervals) {
		const nextEndMs = Math.max(endMs, interval.endMs);
		workMs += nextEndMs - Math.max(endMs, interval.startMs);
		endMs = nextEndMs;
	}

	return workMs;
}

function splitExecution(
	timing: DurationTiming,
	{ work }: WindowPhases,
): { setupMs: number; workMs: number } {
	const { items = [], slots = 1 } = timing;
	const phase: "filesMs" | "testsMs" = `${work}Ms`;
	if (slots === 1 || items.length <= 1) {
		return { setupMs: Math.round(timing.setupMs ?? 0), workMs: Math.round(timing[phase] ?? 0) };
	}

	let largestMs = 0;
	let summedMs = 0;
	let summedSetupMs = 0;
	for (const item of items) {
		const setupMs = item.setupMs ?? 0;
		const itemMs = setupMs + (item[phase] ?? 0);
		summedMs += itemMs;
		summedSetupMs += setupMs;
		largestMs = Math.max(largestMs, itemMs);
	}

	const busyMs = Math.min(timing.executionMs, Math.max(largestMs, summedMs / slots));
	const setupMs = Math.round((busyMs * summedSetupMs) / (summedMs || 1));
	const measuredWorkMs = work === "files" ? measureFileWork(items) : undefined;
	if (measuredWorkMs === undefined) {
		return { setupMs, workMs: Math.round(busyMs) - setupMs };
	}

	const executionMs = Math.round(timing.executionMs);
	const workMs = Math.min(executionMs, Math.round(measuredWorkMs));
	return { setupMs: Math.min(setupMs, executionMs - workMs), workMs };
}
