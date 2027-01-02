import assert from "node:assert/strict";

import type { JestResult } from "../types/jest-result-types.ts";
import type {
	FileInterval,
	TimingBreakdown,
	TimingResult,
	WorkItemTiming,
} from "../types/timing-types.ts";
import { sumFileHostMs } from "./work-item.ts";

export interface DurationPart {
	label: "cli" | "coverage" | "setup" | "staging" | "upload" | WindowPhases["residual" | "work"];
	ms: number;
}

interface WindowPhases {
	residual: "environment" | "startup";
	serialMs: number;
	work: "files" | "tests";
}

export function measureRunPhases(timing: TimingResult, result: JestResult): Array<DurationPart> {
	const hostMs = sumFileHostMs(result.testResults);
	return hostMs === undefined
		? measureDurationBreakdown(timing, {
				residual: "environment",
				serialMs: timing.testsMs,
				work: "tests",
			})
		: measureDurationBreakdown(timing, {
				residual: "startup",
				serialMs: hostMs,
				work: "files",
			});
}

export function measureTimingBreakdown(timing: TimingResult, result: JestResult): TimingBreakdown {
	const { startTime, totalMs } = timing;
	const breakdown: Partial<TimingBreakdown> & Pick<TimingBreakdown, "startTime" | "totalMs"> = {
		startTime,
		totalMs,
	};
	for (const { label, ms } of measureRunPhases(timing, result)) {
		breakdown[`${label}Ms`] = ms;
	}

	const { cliMs } = breakdown;
	assert(cliMs !== undefined);
	return { ...breakdown, cliMs };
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
	timing: TimingResult,
	{ serialMs, work }: WindowPhases,
): { setupMs: number; workMs: number } {
	const { items = [], slots = 1 } = timing;
	if (slots === 1 || items.length <= 1) {
		return { setupMs: Math.round(timing.setupMs ?? 0), workMs: Math.round(serialMs) };
	}

	const phase = `${work}Ms` as const;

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

function measureDurationBreakdown(timing: TimingResult, window: WindowPhases): Array<DurationPart> {
	const { setupMs, workMs } = splitExecution(timing, window);
	const executionMs = Math.round(timing.executionMs);
	const residualMs = Math.max(0, executionMs - workMs - setupMs);
	const uploadMs = Math.round(timing.uploadMs ?? 0);
	const coverageMs = Math.round(timing.coverageMs ?? 0);
	const stagingMs = Math.round(timing.stagingMs ?? 0);
	const outsideExecutionMs = uploadMs + coverageMs + stagingMs;
	const cliMs = Math.max(0, Math.round(timing.totalMs) - executionMs - outsideExecutionMs);
	const parts: Array<DurationPart> = [];

	if (timing.uploadMs !== undefined) {
		parts.push({ label: "upload", ms: uploadMs });
	}

	parts.push({ label: window.residual, ms: residualMs });

	if (setupMs > 0) {
		parts.push({ label: "setup", ms: setupMs });
	}

	parts.push({ label: window.work, ms: workMs }, { label: "cli", ms: cliMs });

	if (stagingMs > 0) {
		parts.push({ label: "staging", ms: stagingMs });
	}

	if (coverageMs > 0) {
		parts.push({ label: "coverage", ms: coverageMs });
	}

	return parts;
}
