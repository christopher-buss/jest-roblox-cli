import type { JestResult } from "../types/jest-result-types.ts";
import type { HostTimeRecord } from "./host-timing.ts";

export function applyHostTime(result: JestResult, record: HostTimeRecord): void {
	const files = new Map(result.testResults.map((file) => [file.testFilePath, file]));
	for (const entry of record.attributed) {
		const file = files.get(entry.file);
		if (file === undefined || entry.hostMs === undefined) {
			continue;
		}

		if (entry.position === undefined) {
			file.hostMs = entry.hostMs;
		} else {
			const test = file.testResults[entry.position - 1];
			if (test !== undefined) {
				test.hostMs = entry.hostMs;
			}
		}
	}
}
