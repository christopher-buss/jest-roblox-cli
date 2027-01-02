import { listBlocked } from "../../gaps/gaps.ts";
import { plural } from "../../terminal/plural.ts";
import type { JestResult, TestCaseResult, TestFileResult } from "../../types/jest-result-types.ts";
import { type DisplayPathOptions, resolveDisplayPath } from "../shared.ts";

const COLLATOR = new Intl.Collator();

export function formatGapSummary(
	result: JestResult,
	options: DisplayPathOptions,
): string | undefined {
	const blocked = listBlocked(result);
	if (blocked.length === 0) {
		return undefined;
	}

	const lines = blocked.flatMap(({ file, gaps, test }) => {
		const path = resolveDisplayPath(file.testFilePath, options);
		const members = Object.entries(gaps)
			.sort(([a], [b]) => COLLATOR.compare(a, b))
			.map(([member, raises]) => {
				return `    ${member}  ${raises.toString()} ${plural(raises, "raise")}`;
			});
		return [
			test === undefined ? `  ${path}` : `  ${path} > ${testName(file, test)}`,
			...members,
		];
	});
	return [`Blocked (${blocked.length.toString()}):`, ...lines].join("\n");
}

function testName(file: TestFileResult, test: TestCaseResult): string {
	const namesakes = file.testResults.filter(({ fullName }) => fullName === test.fullName);
	if (namesakes.length === 1) {
		return test.fullName;
	}

	return `${test.fullName} #${String(file.testResults.indexOf(test) + 1)}`;
}
