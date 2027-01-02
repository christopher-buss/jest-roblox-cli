import type { Utf16Span } from "@isentinel/luau-ast/ast";

import assert from "node:assert/strict";

import { countLinesThroughLastDirective } from "../luau/directive-header.ts";
import { COVERAGE_GLOBAL, type CoverageBucket } from "../protocol/coverage.ts";
import type { CollectorResult, MarkProbe } from "./coverage/accumulator.ts";

type ProbeKind = "after" | "close" | "open" | "point";

interface ProbeInfo {
	column: number;
	kind: ProbeKind;
	line: number;
	spanColumn?: number;
	spanLine?: number;
	text: string;
}

const KIND_RANK = { after: 2, close: 3, open: 0, point: 1 } satisfies Record<ProbeKind, number>;
const TRAILING_WHITESPACE = /\s$/;

export function insertProbes({
	fileKey,
	result,
	source,
}: {
	fileKey: string;
	result: CollectorResult;
	source: string;
}): string {
	const lines = splitLines(source);
	const probes = collectProbes(result);

	applyProbes(lines, probes);

	const directiveHeader = extractDirectiveHeader(lines);

	if (!hasCoverageSites(result)) {
		return directiveHeader + lines.join("\n");
	}

	// Same line as the source: the stack-trace mapper reads the original's map,
	// so the twin must stay line-aligned with it.
	const firstLineParts = buildPreamble(fileKey, result);
	const [originalFirstLine] = lines;
	assert(originalFirstLine !== undefined);
	firstLineParts.push(originalFirstLine);

	lines[0] = firstLineParts.join("; ");

	return directiveHeader + lines.join("\n");
}

function compareProbes(left: ProbeInfo, right: ProbeInfo): number {
	if (left.column !== right.column) {
		return right.column - left.column;
	}

	if (KIND_RANK[left.kind] !== KIND_RANK[right.kind]) {
		return KIND_RANK[left.kind] - KIND_RANK[right.kind];
	}

	if (
		left.spanLine !== undefined &&
		right.spanLine !== undefined &&
		left.spanLine !== right.spanLine
	) {
		return left.spanLine - right.spanLine;
	}

	if (left.spanColumn !== undefined && right.spanColumn !== undefined) {
		return left.spanColumn - right.spanColumn;
	}

	return 0;
}

function statementProbes(result: CollectorResult): Array<ProbeInfo> {
	return Array.from(result.statements, (stmt) => {
		return {
			column: stmt.location.beginColumn,
			kind: "point",
			line: stmt.location.beginLine,
			text: `__cov_s[${stmt.index}] += 1; `,
		};
	});
}

function functionProbes(result: CollectorResult): Array<ProbeInfo> {
	const probes: Array<ProbeInfo> = [];

	for (const func of result.functions) {
		if (func.bodyFirstLine > 0) {
			probes.push({
				column: func.bodyFirstColumn,
				kind: "point",
				line: func.bodyFirstLine,
				text: `__cov_f[${func.index}] += 1; `,
			});
		}
	}

	return probes;
}

function branchPointProbes(result: CollectorResult): Array<ProbeInfo> {
	const probes: Array<ProbeInfo> = [];

	for (const branch of result.branches) {
		for (const [armIndex, arm] of branch.arms.entries()) {
			if (arm.bodyFirstLine > 0) {
				probes.push({
					column: arm.bodyFirstColumn,
					kind: "point",
					line: arm.bodyFirstLine,
					text: `__cov_b[${branch.index}][${armIndex + 1}] += 1; `,
				});
			}
		}
	}

	for (const probe of result.implicitElseProbes) {
		probes.push({
			column: probe.endColumn,
			kind: "point",
			line: probe.endLine,
			text: `else __cov_b[${probe.branchIndex}][${probe.armIndex}] += 1 `,
		});
	}

	return probes;
}

function markText(probe: MarkProbe): string {
	switch (probe.kind) {
		case "after": {
			return `; __cov_b[${probe.branchIndex}][${probe.armIndex}] += 1`;
		}
		case "switch-default": {
			const count = `__cov_b[${probe.branchIndex}][${probe.armIndex}] += 1`;
			return `if not __cov_m${probe.flag} then ${count} end; `;
		}
		case "switch-flag": {
			return `local __cov_m${probe.flag} = false; `;
		}
		case "switch-match": {
			return `__cov_m${probe.flag} = true; `;
		}
	}
}

function markProbes(result: CollectorResult): Array<ProbeInfo> {
	return result.markProbes.map((probe) => {
		return {
			column: probe.column,
			kind: probe.kind === "after" ? "after" : "point",
			line: probe.line,
			text: markText(probe),
		};
	});
}

function pointProbes(result: CollectorResult): Array<ProbeInfo> {
	return [
		...statementProbes(result),
		...functionProbes(result),
		...branchPointProbes(result),
		...markProbes(result),
	];
}

function wrapAround(
	{ beginColumn, beginLine, endColumn, endLine }: Utf16Span,
	[open, close]: readonly [string, string],
): Array<ProbeInfo> {
	return [
		{
			column: beginColumn,
			kind: "open",
			line: beginLine,
			spanColumn: endColumn,
			spanLine: endLine,
			text: open,
		},
		{
			column: endColumn,
			kind: "close",
			line: endLine,
			spanColumn: beginColumn,
			spanLine: beginLine,
			text: close,
		},
	];
}

function entryWrap(call: string): readonly [string, string] {
	return [`(${call} and (`, "))"];
}

function wrapProbes(result: CollectorResult): Array<ProbeInfo> {
	return [
		...result.wrapProbes.flatMap((probe) => {
			return wrapAround(
				probe.exprLocation,
				entryWrap(`__cov_br(${probe.branchIndex}, ${probe.armIndex})`),
			);
		}),
		...result.caseWraps.flatMap((probe) => {
			return wrapAround(probe.exprLocation, [
				`__cov_case(${probe.branchIndex}, ${probe.armIndex}, `,
				")",
			]);
		}),
		...result.statementWraps.flatMap((wrap) => {
			return wrapAround(wrap.exprLocation, entryWrap(`__cov_sw(${wrap.index})`));
		}),
	];
}

function collectProbes(result: CollectorResult): Array<ProbeInfo> {
	return [...pointProbes(result), ...wrapProbes(result)].sort(compareProbes);
}

function applyProbes(mutableLines: Array<string>, probes: Array<ProbeInfo>): void {
	for (const { column, kind, line: probeLine, text } of probes) {
		const lineIndex = probeLine - 1;
		const line = mutableLines[lineIndex];
		assert(line !== undefined);
		const before = line.slice(0, column - 1);
		const after = line.slice(column - 1);
		const shouldInsertSeparator =
			before.length > 0 && !TRAILING_WHITESPACE.test(before) && kind !== "close";
		mutableLines[lineIndex] = before + (shouldInsertSeparator ? " " : "") + text + after;
	}
}

function extractDirectiveHeader(lines: Array<string>): string {
	return lines
		.splice(0, countLinesThroughLastDirective(lines))
		.map((headerLine) => `${headerLine}\n`)
		.join("");
}

function splitLines(source: string): Array<string> {
	const lines: Array<string> = [];
	let position = 0;

	while (position < source.length) {
		const nlPosition = source.indexOf("\n", position);
		if (nlPosition !== -1) {
			let lineEnd = nlPosition;
			if (source[lineEnd - 1] === "\r") {
				lineEnd--;
			}

			lines.push(source.slice(position, lineEnd));
			position = nlPosition + 1;
		} else {
			lines.push(source.slice(position));
			position = source.length;
		}
	}

	return lines;
}

function hasCoverageSites(result: CollectorResult): boolean {
	return (
		result.statements.length > 0 ||
		result.functions.length > 0 ||
		result.branches.length > 0 ||
		result.statementWraps.length > 0
	);
}

function escapeLuauString(value: string): string {
	return value
		.replaceAll("\\", "\\\\")
		.replaceAll('"', '\\"')
		.replaceAll("\n", "\\n")
		.replaceAll("\r", "\\r")
		.replaceAll("\0", "");
}

function bindBucket(field: CoverageBucket): Array<string> {
	const bucket = `_G.${COVERAGE_GLOBAL}[__cov_file_key].${field}`;
	return [`if ${bucket} == nil then ${bucket} = {} end`, `local __cov_${field} = ${bucket}`];
}

function buildBranchInit(result: CollectorResult): Array<string> {
	if (result.branches.length === 0) {
		return [];
	}

	const statements = bindBucket("b");
	for (const branch of result.branches) {
		const zeros = branch.arms.map(() => "0").join(", ");
		statements.push(
			`if __cov_b[${branch.index}] == nil then __cov_b[${branch.index}] = {${zeros}} end`,
		);
	}

	if (result.wrapProbes.length > 0) {
		statements.push(
			"local function __cov_br(__bi, __ai) __cov_b[__bi][__ai] += 1; return true end",
		);
	}

	if (result.caseWraps.length > 0) {
		statements.push(
			"local function __cov_case(__bi, __ai, __hit) if __hit then __cov_b[__bi][__ai] += 1 end; return __hit end",
		);
	}

	return statements;
}

function highestIndex(counters: ReadonlyArray<{ index: number }>): number {
	return Math.max(...counters.map((counter) => counter.index));
}

function zeroFill(field: "f" | "s", count: number): string {
	return `for __i = 1, ${count} do if __cov_${field}[__i] == nil then __cov_${field}[__i] = 0 end end`;
}

function buildPreamble(fileKey: string, result: CollectorResult): Array<string> {
	const escapedKey = escapeLuauString(fileKey);

	const statements = [
		`if _G.${COVERAGE_GLOBAL} == nil then _G.${COVERAGE_GLOBAL} = {} end`,
		`local __cov_file_key = "${escapedKey}"`,
		`if _G.${COVERAGE_GLOBAL}[__cov_file_key] == nil then _G.${COVERAGE_GLOBAL}[__cov_file_key] = {} end`,
		...bindBucket("s"),
	];

	const { statementWraps } = result;
	if (result.statements.length > 0 || statementWraps.length > 0) {
		statements.push(zeroFill("s", highestIndex([...result.statements, ...statementWraps])));
	}

	if (statementWraps.length > 0) {
		statements.push("local function __cov_sw(__si) __cov_s[__si] += 1; return true end");
	}

	if (result.functions.length > 0) {
		statements.push(...bindBucket("f"), zeroFill("f", highestIndex(result.functions)));
	}

	statements.push(...buildBranchInit(result));

	return statements;
}
