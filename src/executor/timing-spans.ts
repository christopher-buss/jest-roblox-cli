import type { BackendTiming, RawBackendEntry } from "../backends/interface.ts";
import { extractLuauTimingFromOutput } from "../jest-output/parser.ts";
import { TOTAL_PHASE } from "../protocol/runner/runner.ts";
import type { TimingCollector } from "../timing/orchestration-collector.ts";
import type { TestFileResult } from "../types/jest-result-types.ts";

export function recordBackendTimingSpans(
	timing: TimingCollector,
	backendTiming: BackendTiming,
): void {
	if (backendTiming.uploadMs !== undefined) {
		timing.record("uploadMs", backendTiming.uploadMs);
	}

	timing.record("executionMs", backendTiming.executionMs);
}

export function recordLuauTimingSpans(
	timing: TimingCollector,
	rawResults: Array<RawBackendEntry>,
): void {
	if (!timing.enabled) {
		return;
	}

	for (const raw of rawResults) {
		const luauTiming = extractLuauTimingFromOutput(raw.entry.jestOutput);
		if (luauTiming !== undefined) {
			recordLuauPhases(timing, luauTiming);
		}
	}
}

export function calculateTestsMs(testResults: ReadonlyArray<TestFileResult>): number {
	let total = 0;
	for (const file of testResults) {
		for (const test of file.testResults) {
			if (test.duration !== undefined) {
				total += test.duration;
			}
		}
	}

	return total;
}

function recordLuauPhases(timing: TimingCollector, luauTiming: Record<string, number>): void {
	for (const [phase, seconds] of Object.entries(luauTiming)) {
		if (phase !== TOTAL_PHASE) {
			timing.record(`luau.${phase}`, seconds * 1000);
		}
	}
}
