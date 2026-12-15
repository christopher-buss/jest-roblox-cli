import { type Type, type } from "arktype";

import type { GapRecord, GapTally } from "../../gaps/gaps.ts";
import { testFileResultSchema } from "../../jest-output/jest-result-schema.ts";
import type { SnapshotWrites } from "../../protocol/runner-fields.ts";
import { TestProgress, testProgressSchema } from "../../protocol/test-progress.ts";
import type { TestFileResult } from "../../types/jest-result-types.ts";
import { MissingGapRecordError } from "../../utils/infrastructure-failure.ts";

export interface JobProgress {
	files: Array<FinishedFile>;
	fileWindows: Array<FileWindow>;
	gaps: GapRecord | undefined;
	windows: Array<TestWindow>;
}

interface FileWindow {
	ended?: number;
	file: string;
	started: number;
}

interface TestWindow extends FileWindow {
	position: number;
	test: string;
}

type FinishedFile = TestFileResult & { numTodoTests?: number; snapshotWrites?: SnapshotWrites };

let fileResultSchema: Type<FinishedFile> | undefined;

interface ProgressState {
	active?: undefined | { gaps: GapTally; window: TestWindow };
	attributed: GapRecord["attributed"];
	file?: FileWindow | undefined;
	files: Array<FinishedFile>;
	fileWindows: Array<FileWindow>;
	latestFileGaps?: GapTally;
	windows: Array<TestWindow>;
}

export function readJobProgress(
	progressPrefix: string,
	output: ReadonlyArray<{ kind: string; message: string }>,
): JobProgress {
	const unattributed: GapTally = {};
	const state: ProgressState = { attributed: [], files: [], fileWindows: [], windows: [] };
	let hasGaps = false;

	for (const [index, { kind, message }] of output.entries()) {
		if (kind === "missing") {
			tallyGap(state.active?.gaps ?? state.latestFileGaps ?? unattributed, message);
			hasGaps = true;
		} else if (kind === "print" && message.startsWith(progressPrefix)) {
			const marker = readMarker(message.slice(progressPrefix.length));
			if (marker[0] === TestProgress.FileResult) {
				fileResultSchema ??= testFileResultSchema.and(
					type({
						"numTodoTests?": "number",
						"snapshotWrites?": type({ "[string]": "string" }),
					}),
				);
				state.files.push(fileResultSchema.assert(marker[1]));
			} else {
				moveBoundary(state, { index, marker });
			}
		}
	}

	return {
		files: state.files,
		fileWindows: state.fileWindows,
		gaps: hasGaps ? { attributed: state.attributed, unattributed } : undefined,
		windows: state.windows,
	};
}

function readMarker(payload: string): typeof testProgressSchema.infer {
	try {
		return testProgressSchema.assert(JSON.parse(payload));
	} catch (err) {
		throw new MissingGapRecordError("r-engine printed invalid test progress", { cause: err });
	}
}

function startTest(
	state: ProgressState,
	{ position, started, test }: Pick<TestWindow, "position" | "started" | "test">,
): void {
	if (state.file === undefined || state.active !== undefined) {
		throw new MissingGapRecordError(
			"r-engine started a test outside its file or before the previous test ended",
		);
	}

	const { file } = state.file;
	const window = { file, position, started, test };
	const gaps: GapTally = {};
	state.active = { gaps, window };
	state.windows.push(window);
	state.attributed.push({ file, gaps, position, test });
}

function startFile(state: ProgressState, window: FileWindow): void {
	if (state.file !== undefined) {
		throw new MissingGapRecordError("r-engine started a file before the previous file ended");
	}

	const gaps: GapTally = {};
	state.file = window;
	state.latestFileGaps = gaps;
	state.fileWindows.push(window);
	state.attributed.push({ file: window.file, gaps });
}

function moveBoundary(
	state: ProgressState,
	{
		index,
		marker,
	}: {
		index: number;
		marker: Exclude<typeof testProgressSchema.infer, [typeof TestProgress.FileResult, unknown]>;
	},
): void {
	switch (marker[0]) {
		case TestProgress.FileEnd: {
			if (state.file === undefined) {
				throw new MissingGapRecordError("r-engine ended a file that was not running");
			}

			state.file.ended = index;
			state.file = undefined;
			state.active = undefined;
			return;
		}
		case TestProgress.FileStart: {
			startFile(state, { file: marker[1], started: index });
			return;
		}
		case TestProgress.TestStart: {
			startTest(state, { position: marker[2], started: index, test: marker[1] });
			return;
		}
		case TestProgress.TestEnd: {
			if (state.active?.window.position !== marker[1]) {
				throw new MissingGapRecordError("r-engine ended a test that was not running");
			}

			state.active.window.ended = index;
			state.active = undefined;
		}
	}
}

function tallyGap(gaps: GapTally, message: string): void {
	const suffix = " is not emulated";
	const member = message.slice(0, -suffix.length);
	if (
		member === "" ||
		!message.endsWith(suffix) ||
		["\n", "\r", "\u2028", "\u2029"].some((lineBreak) => member.includes(lineBreak))
	) {
		throw new MissingGapRecordError(`r-engine printed an invalid missing line: ${message}`);
	}

	gaps[member] = (gaps[member] ?? 0) + 1;
}
