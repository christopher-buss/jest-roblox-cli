export interface FileDiff {
	hunks: Array<DiffHunk>;
	isNew: boolean;
	path: string;
}

export type FileDiffResult = { failedHunk: string } | { text: string };

interface DiffHunk {
	after: Array<string>;
	before: Array<string>;
	header: string;
	start: number;
}

interface BlockSearch {
	block: ReadonlyArray<string>;
	expected: number;
	floor: number;
	lines: ReadonlyArray<string>;
}

const FILE_HEADER = /^diff --git a\/.+ b\/(.+)$/;
const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/;
const LINE_BREAK = /\r?\n/;
const NEW_FILE = "--- /dev/null";

export function parseGitDiff(text: string): Array<FileDiff> {
	const files: Array<FileDiff> = [];
	for (const line of text.split(LINE_BREAK)) {
		const file = FILE_HEADER.exec(line)?.[1];
		const start = HUNK_HEADER.exec(line)?.[1];
		const current = files.at(-1);
		const hunks = current?.hunks;
		if (file !== undefined) {
			files.push({ hunks: [], isNew: false, path: file });
		} else if (line === NEW_FILE && current !== undefined && hunks?.length === 0) {
			current.isNew = true;
		} else if (start !== undefined) {
			hunks?.push({ after: [], before: [], header: line, start: Number(start) });
		} else {
			addHunkLine(hunks?.at(-1), line);
		}
	}

	return files;
}

export function applyFileDiff(source: string, diff: FileDiff): FileDiffResult {
	const eol = source.includes("\r\n") ? "\r\n" : "\n";
	const hasFinalNewline = source.endsWith("\n");
	const lines = source.split(LINE_BREAK);
	if (hasFinalNewline) {
		lines.pop();
	}

	let delta = 0;
	let floor = 0;
	for (const hunk of diff.hunks) {
		const expected = Math.max(hunk.start - 1 + delta, floor);
		const at = findBlock({ block: hunk.before, expected, floor, lines });
		if (at === undefined) {
			return { failedHunk: hunk.header };
		}

		lines.splice(at, hunk.before.length, ...hunk.after);
		delta += hunk.after.length - hunk.before.length;
		floor = at + hunk.after.length;
	}

	return { text: lines.join(eol) + (hasFinalNewline ? eol : "") };
}

function addHunkLine(hunk: DiffHunk | undefined, line: string): void {
	const body = line.slice(1);
	if (line.startsWith(" ")) {
		hunk?.before.push(body);
		hunk?.after.push(body);
	} else if (line.startsWith("-")) {
		hunk?.before.push(body);
	} else if (line.startsWith("+")) {
		hunk?.after.push(body);
	}
}

function matchesAt({ block, lines }: BlockSearch, at: number): boolean {
	return block.every((line, index) => lines[at + index] === line);
}

function findBlock(search: BlockSearch): number | undefined {
	const { expected, floor, lines } = search;
	for (let distance = 0; distance <= lines.length; distance++) {
		for (const at of [expected - distance, expected + distance]) {
			if (at >= floor && at <= lines.length && matchesAt(search, at)) {
				return at;
			}
		}
	}

	return undefined;
}
