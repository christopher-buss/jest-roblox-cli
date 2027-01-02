import type { AstExpr, AstExprCall, LuauSpan } from "@isentinel/luau-ast/ast";
import type { ParseSuccess } from "@isentinel/luau-ast/parser";
import { visitBlock } from "@isentinel/luau-ast/visit";

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";

import { luauParser } from "../../luau/parser.ts";
import { buildAncestorChain, readMode } from "../ancestor-chain.ts";
import type {
	CollectedFile,
	RawTestDefinition,
	TestCallee,
	TestMode,
	TypeTestDiagnostic,
} from "../typecheck-types.ts";
import { applyLuauExpectErrors } from "./luau-expect-error.ts";

const LINE_SPLIT = /\r?\n/;
const TEST_FUNCTIONS = new Set(["describe", "it"]);
const MODE_DIRECTIVE = /^--!(nocheck|nonstrict|strict)\s*$/;

const STRICT_MESSAGE =
	"Luau Type Tests must start with --!strict; without it lute skips or relaxes the checks.";

export function collectLuauTestDefinitions(source: string, filePath: string): CollectedFile {
	const locations = createByteLocationsIndexMap(source);
	const parsed = luauParser.parse(source);
	if (!parsed.ok) {
		return fileProblem(locations, {
			code: "SyntaxError",
			filePath,
			message: parsed.errors.join("\n"),
		});
	}

	if (!hasStrictDirective(source, parsed)) {
		return fileProblem(locations, { code: "StrictMode", filePath, message: STRICT_MESSAGE });
	}

	const raw: Array<RawTestDefinition> = [];
	visitBlock(parsed.root, {
		visitExprCall(node) {
			const definition = extractDefinition(node, locations);
			if (definition) {
				raw.push(definition);
			}

			return true;
		},
	});

	return {
		definitions: buildAncestorChain(raw),
		locations,
		resolve: (diagnostics) => applyLuauExpectErrors({ diagnostics, filePath, parsed, source }),
	};
}

function createByteLocationsIndexMap(source: string): Map<string, number> {
	const map = new Map<string, number>();
	let offset = 0;
	let line = 1;
	let column = 1;

	for (const char of source) {
		map.set(`${String(line)}:${String(column)}`, offset);
		const size = Buffer.byteLength(char);
		offset += size;

		if (char === "\n") {
			line++;
			column = 1;
		} else {
			column += size;
		}
	}

	map.set(`${String(line)}:${String(column)}`, offset);
	return map;
}

function fileProblem(
	locations: Map<string, number>,
	{ code, filePath, message }: Pick<TypeTestDiagnostic, "code" | "filePath" | "message">,
): CollectedFile {
	return {
		definitions: [],
		locations,
		resolve: () => [{ code, column: 0, filePath, line: 0, message }],
	};
}

function hasStrictDirective(source: string, parsed: ParseSuccess): boolean {
	const lines = source.split(LINE_SPLIT).map((line) => Buffer.from(line));
	const firstStatement = parsed.root.body[0]?.location.beginLine ?? Infinity;
	for (const { location } of parsed.comments) {
		if (location.beginLine >= firstStatement) {
			break;
		}

		const text = String(lines[location.beginLine - 1]?.subarray(location.beginColumn - 1));
		const mode = MODE_DIRECTIVE.exec(text)?.[1];
		if (mode !== undefined) {
			return mode === "strict";
		}
	}

	return false;
}

function readName(expression: AstExpr): string | undefined {
	if (expression.type === "AstExprGlobal") {
		return expression.global;
	}

	if (expression.type === "AstExprIndexName") {
		return expression.index;
	}

	return expression.type === "AstExprLocal" ? expression.local.name : undefined;
}

function readTarget(expression: AstExpr): AstExpr | undefined {
	if (expression.type === "AstExprCall") {
		return expression.func;
	}

	return expression.type === "AstExprIndexName" || expression.type === "AstExprInstantiate"
		? expression.expr
		: undefined;
}

function readCallee(callee: AstExpr): TestCallee | undefined {
	let mode: TestMode = {};
	let current: AstExpr | undefined = callee;
	while (current !== undefined) {
		const name = readName(current);
		if (name !== undefined && TEST_FUNCTIONS.has(name)) {
			return { name, ...mode };
		}

		mode = readMode(name, mode);
		current = readTarget(current);
	}

	return undefined;
}

function isEachTable({ func }: AstExprCall): boolean {
	return func.type === "AstExprIndexName" && func.index === "each";
}

function offsetOf(
	locations: Map<string, number>,
	{ column, line }: { column: number; line: number },
): number {
	const offset = locations.get(`${String(line)}:${String(column)}`);
	assert(
		offset !== undefined,
		`luau-ast span ${String(line)}:${String(column)} is outside the source`,
	);
	return offset;
}

function spanOffsets(
	span: LuauSpan,
	locations: Map<string, number>,
): { end: number; start: number } {
	return {
		end: offsetOf(locations, { column: span.endColumn, line: span.endLine }),
		start: offsetOf(locations, { column: span.beginColumn, line: span.beginLine }),
	};
}

function extractDefinition(
	node: AstExprCall,
	locations: Map<string, number>,
): RawTestDefinition | undefined {
	const callee = readCallee(node.func);
	if (callee === undefined || isEachTable(node)) {
		return undefined;
	}

	const firstArgument = node.args[0];
	if (firstArgument?.type !== "AstExprConstantString") {
		return undefined;
	}

	return {
		...callee,
		name: firstArgument.value,
		...spanOffsets(node.location, locations),
		type: callee.name === "it" ? "test" : "suite",
	};
}
