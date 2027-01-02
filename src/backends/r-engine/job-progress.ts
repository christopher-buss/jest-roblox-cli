import { type Out, type Type, type } from "arktype";

import { MissingGapRecordError } from "../../errors/infrastructure-failure.ts";
import type { GapRecord, GapTally } from "../../gaps/gaps.ts";
import type { HostTimeRecord } from "../../host-time/host-timing.ts";
import { testFileResultSchema } from "../../jest-output/jest-result-schema.ts";
import type { SnapshotWrites } from "../../protocol/runner/runner-fields.ts";
import { TestProgress, testProgressSchema } from "../../protocol/runner/test-progress.ts";
import type { TestFileResult } from "../../types/jest-result-types.ts";
import type { FileInterval } from "../../types/timing-types.ts";

export interface JobProgress {
	fileIntervals?: ReadonlyArray<FileInterval>;
	files: Array<FinishedFile>;
	fileWindows: Array<FileWindow>;
	gaps: GapRecord | undefined;
	hostTime?: HostTimeRecord;
	unfinishedFileHostTime?: Attribution;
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
type Attribution = GapRecord["attributed"][number];

interface ActiveWindow<Window> {
	entry: Attribution;
	hostSeconds: number | undefined;
	window: Window;
}

let fileResultSchema: Type<(In: FinishedFile) => Out<FinishedFile>> | undefined;

interface ProgressState {
	active?: ActiveWindow<TestWindow> | undefined;
	attributed: GapRecord["attributed"];
	file?: ActiveWindow<FileWindow> | undefined;
	fileIntervals: Array<FileInterval>;
	files: Array<FinishedFile>;
	fileWindows: Array<FileWindow>;
	hostTime: Map<Attribution, Attribution & { hostMs: number }> | undefined;
	lastHostSeconds?: number | undefined;
	latestFileGaps?: GapTally;
	testEntries: Map<number, Attribution>;
	windows: Array<TestWindow>;
}

export function readJobProgress(
	progressPrefix: string,
	output: ReadonlyArray<{ kind: string; message: string }>,
): JobProgress {
	const unattributed: GapTally = {};
	const state: ProgressState = {
		attributed: [],
		fileIntervals: [],
		files: [],
		fileWindows: [],
		hostTime: new Map(),
		testEntries: new Map(),
		windows: [],
	};
	let hasGaps = false;

	for (const [index, { kind, message }] of output.entries()) {
		if (kind === "missing") {
			tallyGap(state.active?.entry.gaps ?? state.latestFileGaps ?? unattributed, message);
			hasGaps = true;
		} else if (kind === "print" && message.startsWith(progressPrefix)) {
			readProgressMarker(state, { index, payload: message.slice(progressPrefix.length) });
		}
	}

	return {
		files: state.files,
		fileWindows: state.fileWindows,
		gaps: hasGaps ? { attributed: state.attributed, unattributed } : undefined,
		...readHostTime(state),
		windows: state.windows,
	};
}

function readHostTime({
	file,
	fileIntervals,
	hostTime,
	lastHostSeconds,
}: ProgressState): Pick<JobProgress, "fileIntervals" | "hostTime" | "unfinishedFileHostTime"> {
	if (hostTime === undefined) {
		return {};
	}

	const timing: Pick<JobProgress, "fileIntervals" | "hostTime" | "unfinishedFileHostTime"> = {};
	if (hostTime.size > 0) {
		timing.hostTime = { attributed: [...hostTime.values()] };
	}

	if (file === undefined && fileIntervals.length > 0) {
		timing.fileIntervals = fileIntervals;
	}

	if (lastHostSeconds !== undefined && file?.hostSeconds !== undefined) {
		timing.unfinishedFileHostTime = {
			...file.entry,
			hostMs: (lastHostSeconds - file.hostSeconds) * 1000,
		};
	}

	return timing;
}

function readFileResult(value: unknown): FinishedFile {
	fileResultSchema ??= testFileResultSchema.and(
		type({
			"numTodoTests?": "number",
			"snapshotWrites?": type({ "[string]": "string" }),
		}),
	);
	return fileResultSchema.assert(value);
}

function readMarker(payload: string): typeof testProgressSchema.infer {
	try {
		return testProgressSchema.assert(JSON.parse(payload));
	} catch (err) {
		throw new MissingGapRecordError("r-engine printed invalid test progress", { cause: err });
	}
}

function recordHostSample(state: ProgressState, hostSeconds: number | undefined): void {
	if (hostSeconds === undefined) {
		state.hostTime = undefined;
	}

	state.lastHostSeconds = hostSeconds;
}

function startTest(
	state: ProgressState,
	{
		hostSeconds,
		position,
		started,
		test,
	}: Pick<TestWindow, "position" | "started" | "test"> & {
		hostSeconds: number | undefined;
	},
): void {
	if (state.file === undefined || state.active !== undefined) {
		throw new MissingGapRecordError(
			"r-engine started a test outside its file or before the previous test ended",
		);
	}

	const { file } = state.file.window;
	const window = { file, position, started, test };
	recordHostSample(state, hostSeconds);
	let entry = state.testEntries.get(position);
	if (entry === undefined) {
		entry = { file, gaps: {}, position, test };
		state.testEntries.set(position, entry);
		state.attributed.push(entry);
	}

	state.active = { entry, hostSeconds, window };
	state.windows.push(window);
}

function startFile(
	state: ProgressState,
	{ hostSeconds, ...window }: FileWindow & { hostSeconds: number | undefined },
): void {
	if (state.file !== undefined) {
		throw new MissingGapRecordError("r-engine started a file before the previous file ended");
	}

	const gaps: GapTally = {};
	const entry = { file: window.file, gaps };
	recordHostSample(state, hostSeconds);

	state.file = { entry, hostSeconds, window };
	state.latestFileGaps = gaps;
	state.testEntries.clear();
	state.fileWindows.push(window);
	state.attributed.push(entry);
}

function endWindow(
	state: ProgressState,
	{
		active,
		hostSeconds,
		index,
	}: {
		active: ActiveWindow<FileWindow>;
		hostSeconds: number | undefined;
		index: number;
	},
): void {
	active.window.ended = index;
	recordHostSample(state, hostSeconds);
	if (hostSeconds === undefined || active.hostSeconds === undefined) {
		return;
	}

	const hostMs = (hostSeconds - active.hostSeconds) * 1000;
	const recorded = state.hostTime?.get(active.entry);
	if (recorded === undefined) {
		state.hostTime?.set(active.entry, { ...active.entry, hostMs });
	} else {
		recorded.hostMs += hostMs;
	}
}

function finishFile(
	state: ProgressState,
	{ hostSeconds, index }: { hostSeconds: number | undefined; index: number },
): void {
	const { file } = state;
	if (file === undefined) {
		throw new MissingGapRecordError("r-engine ended a file that was not running");
	}

	endWindow(state, { active: file, hostSeconds, index });
	if (hostSeconds !== undefined && file.hostSeconds !== undefined) {
		state.fileIntervals.push({ endMs: hostSeconds * 1000, startMs: file.hostSeconds * 1000 });
	}

	state.file = undefined;
	state.active = undefined;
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
			finishFile(state, { hostSeconds: marker[1], index });
			return;
		}
		case TestProgress.FileStart: {
			startFile(state, { file: marker[1], hostSeconds: marker[2], started: index });
			return;
		}
		case TestProgress.TestStart: {
			const [, test, position, hostSeconds] = marker;
			startTest(state, { hostSeconds, position, started: index, test });
			return;
		}
		case TestProgress.TestEnd: {
			if (state.active?.window.position !== marker[1]) {
				throw new MissingGapRecordError("r-engine ended a test that was not running");
			}

			endWindow(state, { active: state.active, hostSeconds: marker[2], index });
			state.active = undefined;
		}
	}
}

function readProgressMarker(
	state: ProgressState,
	{ index, payload }: { index: number; payload: string },
): void {
	const marker = readMarker(payload);
	if (marker[0] === TestProgress.FileResult) {
		state.files.push(readFileResult(marker[1]));
	} else {
		moveBoundary(state, { index, marker });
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
