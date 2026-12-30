import type { SourceBytes, Utf16Span } from "@isentinel/luau-ast";
import { indexSourceBytes } from "@isentinel/luau-ast";
import type { LuauSpan } from "@isentinel/luau-ast/ast";

import type { CollectorResult } from "../coverage/accumulator.ts";

export function toUtf16Columns(result: CollectorResult<LuauSpan>, source: string): CollectorResult {
	const bytes = indexSourceBytes(source);

	return {
		branches: result.branches.map((branch) => {
			return { ...branch, arms: branch.arms.map((arm) => convertBody(arm, bytes)) };
		}),
		caseWraps: result.caseWraps.map((probe) => {
			return { ...probe, exprLocation: bytes.toUtf16Span(probe.exprLocation) };
		}),
		functions: result.functions.map((func) => convertBody(func, bytes)),
		implicitElseProbes: result.implicitElseProbes.map((probe) => {
			return { ...probe, endColumn: bytes.toUtf16Column(probe.endLine, probe.endColumn) };
		}),
		markProbes: result.markProbes.map((probe) => {
			return { ...probe, column: bytes.toUtf16Column(probe.line, probe.column) };
		}),
		statements: result.statements.map((statement) => {
			return { ...statement, location: bytes.toUtf16Span(statement.location) };
		}),
		statementWraps: result.statementWraps.map((wrap) => {
			return { ...wrap, exprLocation: bytes.toUtf16Span(wrap.exprLocation) };
		}),
		wrapProbes: result.wrapProbes.map((probe) => {
			return { ...probe, exprLocation: bytes.toUtf16Span(probe.exprLocation) };
		}),
	};
}

function convertBody<
	T extends { bodyFirstColumn: number; bodyFirstLine: number; location: LuauSpan },
>(node: T, bytes: SourceBytes): T & { location: Utf16Span } {
	const isPointProbe = node.bodyFirstLine !== 0;

	return {
		...node,
		bodyFirstColumn: isPointProbe
			? bytes.toUtf16Column(node.bodyFirstLine, node.bodyFirstColumn)
			: node.bodyFirstColumn,
		location: bytes.toUtf16Span(node.location),
	};
}
