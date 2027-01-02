import type { RawErrorsMap, TypeTestDiagnostic } from "../typecheck-types.ts";

const CONFIG_FILE = /\.jsonc?$/;
const LINE_SPLIT = /\r?\n/;
const TSC_ERROR_DETAIL = /^error TS(?<code>\d+): (?<message>[\s\S]*)$/;

interface TscPosition {
	column: number;
	line: number;
}

interface TscErrorDetail {
	code: string;
	message: string;
}

export function parseTscOutput(stdout: string, tsconfig: string): RawErrorsMap {
	const map: RawErrorsMap = new Map();
	let previousError: TypeTestDiagnostic | undefined;

	for (const line of stdout.split(LINE_SPLIT)) {
		if (line === "") {
			continue;
		}

		if (line.startsWith(" ")) {
			if (previousError !== undefined) {
				previousError.message += `\n${line}`;
			}

			continue;
		}

		const info = parseProjectError(line, tsconfig) ?? parseTscErrorLine(line);
		previousError = info;
		if (info === undefined) {
			continue;
		}

		const existing = map.get(info.filePath);
		if (existing) {
			existing.push(info);
		} else {
			map.set(info.filePath, [info]);
		}
	}

	return map;
}

function parseTscErrorDetail(text: string): TscErrorDetail | undefined {
	const groups = TSC_ERROR_DETAIL.exec(text)?.groups;
	if (groups === undefined) {
		return undefined;
	}

	return { code: `TS${String(groups["code"])}`, message: String(groups["message"]).trim() };
}

function parseProjectError(line: string, tsconfig: string): TypeTestDiagnostic | undefined {
	const detail = parseTscErrorDetail(line);
	if (detail === undefined) {
		return undefined;
	}

	return { ...detail, column: 0, filePath: tsconfig, line: 0, stopsCheck: true };
}

function parsePosition(rest: string, closeParenIndex: number): TscPosition | undefined {
	const position = rest.slice(1, closeParenIndex);
	const [lineString, columnString] = position.split(",", 2);
	if (lineString === "" || columnString === undefined || columnString === "") {
		return undefined;
	}

	return { column: Number(columnString), line: Number(lineString) };
}

function parseTscErrorLine(line: string): TypeTestDiagnostic | undefined {
	const parenIndex = line.lastIndexOf("(", line.indexOf("): error TS"));
	const filePath = line.slice(0, parenIndex);
	const rest = line.slice(parenIndex);
	const closeParenIndex = rest.indexOf(")");
	const position = parsePosition(rest, closeParenIndex);
	if (position === undefined) {
		return undefined;
	}

	const detail = parseTscErrorDetail(rest.slice(closeParenIndex + "): ".length));
	if (detail === undefined) {
		return undefined;
	}

	return {
		code: detail.code,
		column: position.column,
		filePath,
		line: position.line,
		message: detail.message,
		...(CONFIG_FILE.test(filePath) ? { stopsCheck: true } : {}),
	};
}
