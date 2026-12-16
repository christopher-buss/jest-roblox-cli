import type { TestFileResult } from "../types/jest-result-types.ts";
import type { WorkItemTiming } from "../types/timing-types.ts";

export function sumFileHostMs(files: ReadonlyArray<TestFileResult>): number | undefined {
	const times = files.flatMap(({ hostMs }) => hostMs ?? []);
	return times.length === 0 ? undefined : times.reduce((sum, ms) => sum + ms, 0);
}

export function measureWorkItem(
	files: ReadonlyArray<TestFileResult>,
	{ setupMs, testsMs }: Pick<WorkItemTiming, "setupMs" | "testsMs">,
): WorkItemTiming {
	return { filesMs: sumFileHostMs(files), setupMs, testsMs };
}
