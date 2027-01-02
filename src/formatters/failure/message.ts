import assert from "node:assert/strict";

const SNAPSHOT_HEADER = /^- Snapshot\s+- \d+/;
const EXPECTED_VALUE = /Expected\b.*?:\s*(.+)/;
const RECEIVED_VALUE = /Received\b.*?:\s*(.+)/;
const ROBLOX_PATH_CHAIN = /^(?:[A-Za-z][\w.@-]*:\d+:\s*)+/;

const EXEC_ERROR_HINTS: Array<[pattern: RegExp, hint: string]> = [
	[
		/loadstring\(\) is not available/,
		'loadstring() must be enabled for Jest to run. Add to your project.json:\n\n  "ServerScriptService": {\n    "$properties": {\n      "LoadStringEnabled": true\n    }\n  }',
	],
];

export interface ParsedError {
	expected?: string | undefined;
	message: string;
	received?: string | undefined;
	snapshotDiff?: string | undefined;
}

export function getExecErrorHint(message: string): string | undefined {
	for (const [pattern, hint] of EXEC_ERROR_HINTS) {
		if (pattern.test(message)) {
			return hint;
		}
	}

	return undefined;
}

export function parseErrorMessage(message: string): ParsedError {
	const lines = message.split("\n");
	const firstLine = lines[0];
	assert(firstLine !== undefined);

	const snapshotHeaderIndex = lines.findIndex((line) => SNAPSHOT_HEADER.test(line));
	if (snapshotHeaderIndex !== -1) {
		const diffLines: Array<string> = [];
		for (let index = snapshotHeaderIndex; index < lines.length; index++) {
			// oxlint-disable-next-line typescript/no-non-null-assertion -- Loop condition
			const line = lines[index]!;
			if (line.startsWith("[string ")) {
				break;
			}

			diffLines.push(line);
		}

		return {
			message: firstLine,
			snapshotDiff: diffLines.join("\n").trimEnd(),
		};
	}

	const expectedMatch = EXPECTED_VALUE.exec(message);
	const receivedMatch = RECEIVED_VALUE.exec(message);
	return {
		expected: expectedMatch?.[1],
		message: firstLine,
		received: receivedMatch?.[1],
	};
}

export function cleanExecErrorMessage(raw: string): string {
	const lines = raw.split("\n");

	let contentLine: string | undefined;
	let isPastHeader = false;
	for (const line of lines) {
		const trimmed = line.trim();
		if (trimmed.startsWith("●")) {
			isPastHeader = true;
			continue;
		}

		if (isPastHeader && trimmed !== "") {
			contentLine = trimmed;
			break;
		}
	}

	if (contentLine === undefined) {
		return raw.trim();
	}

	return contentLine.replace(ROBLOX_PATH_CHAIN, "");
}
