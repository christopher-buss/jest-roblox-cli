import type { GapRecord } from "../../gaps/gaps.ts";
import type { HostTimeRecord } from "../../host-time/host-timing.ts";
import { LuauScriptError } from "../../jest-output/luau-script-error.ts";
import { extractLuauTimingFromOutput, parseJestOutput } from "../../jest-output/parser.ts";
import type { EnvelopeEntry } from "../../protocol/envelope.ts";
import { mergeJestResults } from "../../types/jest-result-merge.ts";
import type { JestResult, TestFileResult } from "../../types/jest-result-types.ts";
import type { RawBackendEntry } from "../interface.ts";
import type { JobProgress } from "./job-progress.ts";

type FinalResult = ReturnType<typeof parseJestOutput>;

export function defaultTimeoutReason(): string {
	return "Timed out";
}

export function timedOutJob({
	entry,
	paths,
	progress,
	reason = defaultTimeoutReason(),
}: {
	entry: EnvelopeEntry | undefined;
	paths: ReadonlyArray<string>;
	progress: JobProgress;
	reason?: string | undefined;
}): Pick<RawBackendEntry, "entry" | "gaps" | "hostTime"> {
	const { hookCauses, parsed, runnerMessage } = readFinalResult(entry);
	const result = parsed?.result ?? mergeJestResults(progress.files.map(suiteResult));
	const finished = new Set(result.testResults.map(({ testFilePath }) => testFilePath));
	const unfinished = new Set(paths.filter((path) => !finished.has(path)));
	const running = progress.fileWindows.find(({ ended }) => ended === undefined)?.file;
	const lastTest = progress.windows.findLast(({ file }) => file === running);
	const timeouts = Array.from(unfinished, (file) => {
		return timeoutFile(file, { lastTest, reason, runnerMessage, running });
	});
	return {
		entry: {
			...entry,
			jestOutput: JSON.stringify({
				runner: runnerFields({ entry, files: progress.files, hookCauses, result: parsed }),
				success: true,
				value: {
					...result,
					startTime: parsed?.result.startTime ?? 0,
					success: false,
					testResults: [...result.testResults, ...timeouts],
				},
			}),
		},
		gaps: timeoutGaps(progress.gaps, unfinished),
		hostTime: timeoutHostTime(progress, { finished, unfinished }),
	};
}

function timeoutHostTime(
	{ hostTime, unfinishedFileHostTime }: JobProgress,
	{ finished, unfinished }: { finished: ReadonlySet<string>; unfinished: ReadonlySet<string> },
): HostTimeRecord | undefined {
	const attributed = hostTime?.attributed.filter(({ file }) => finished.has(file)) ?? [];
	if (unfinishedFileHostTime !== undefined && unfinished.has(unfinishedFileHostTime.file)) {
		attributed.push(unfinishedFileHostTime);
	}

	return attributed.length === 0 ? undefined : { attributed };
}

function timeoutFile(
	file: string,
	{
		lastTest,
		reason,
		runnerMessage,
		running,
	}: {
		lastTest: JobProgress["windows"][number] | undefined;
		reason: string;
		runnerMessage: string | undefined;
		running: string | undefined;
	},
): TestFileResult {
	let message = `${reason} before ${file} started`;
	if (file === running) {
		if (lastTest === undefined) {
			message = `${reason} in file load or a hook: ${file}`;
		} else {
			const where = lastTest.ended === undefined ? " > " : " after ";
			message = `${reason}. Last seen: ${file}${where}${lastTest.test}`;
		}
	}

	return {
		failureMessage: runnerMessage === undefined ? message : `${message}\n${runnerMessage}`,
		numFailingTests: 0,
		numPassingTests: 0,
		numPendingTests: 0,
		testFilePath: file,
		testResults: [],
		timedOut: true,
	};
}

function readFinalResult(entry: EnvelopeEntry | undefined): {
	hookCauses?: Array<string> | undefined;
	parsed?: FinalResult;
	runnerMessage?: string | undefined;
} {
	if (entry === undefined) {
		return {};
	}

	try {
		return { parsed: parseJestOutput(entry.jestOutput) };
	} catch (err) {
		if (err instanceof LuauScriptError) {
			return {
				hookCauses: err.hookCauses,
				runnerMessage: err.timedOut === true ? err.message : undefined,
			};
		}

		throw err;
	}
}

function runnerFields({
	entry,
	files,
	hookCauses,
	result,
}: {
	entry: EnvelopeEntry | undefined;
	files: JobProgress["files"];
	hookCauses: Array<string> | undefined;
	result: FinalResult | undefined;
}): Record<string, unknown> {
	if (entry === undefined || result === undefined) {
		return {
			hookCauses,
			snapshotWrites: Object.assign({}, ...files.map((file) => file.snapshotWrites)),
		};
	}

	return {
		coverage: result.coverageData,
		perTestCoverage: result.perTestCoverage,
		setup: result.setupSeconds,
		snapshotWrites: result.snapshotWrites,
		timing: extractLuauTimingFromOutput(entry.jestOutput),
	};
}

function suiteResult({
	snapshotWrites: _snapshotWrites,
	...file
}: JobProgress["files"][number]): JestResult {
	const { numFailingTests, numPassingTests, numPendingTests, numTodoTests: todos = 0 } = file;
	return {
		numFailedTests: numFailingTests,
		numPassedTests: numPassingTests,
		numPendingTests,
		numTodoTests: todos,
		numTotalTests: numFailingTests + numPassingTests + numPendingTests + todos,
		startTime: 0,
		// Stryker disable next-line BooleanLiteral: The timeout result always overrides the merged success.
		success: true,
		testResults: [file],
	};
}

function timeoutGaps(
	gaps: GapRecord | undefined,
	unfinished: ReadonlySet<string>,
): GapRecord | undefined {
	if (gaps === undefined) {
		return undefined;
	}

	return {
		...gaps,
		attributed: gaps.attributed.map((entry) => {
			return unfinished.has(entry.file) ? { file: entry.file, gaps: entry.gaps } : entry;
		}),
	};
}
