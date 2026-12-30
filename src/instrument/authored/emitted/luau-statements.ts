import type {
	AstExpr,
	AstExprFunction,
	AstExprTable,
	AstStat,
	AstStatBlock,
	AstStatFor,
	AstStatForIn,
	AstStatRepeat,
	AstStatWhile,
	LuauSpan,
} from "@isentinel/luau-ast/ast";
import { visitStatement } from "@isentinel/luau-ast/visit";

export interface LuauRange {
	readonly from: LuauPosition;
	readonly until: LuauPosition;
}

export interface LuauFunction {
	readonly name: string | undefined;
	readonly func: AstExprFunction;
	readonly start: LuauPosition;
}

interface LuauPosition {
	readonly column: number;
	readonly line: number;
}

type LuauLoop = AstStatFor | AstStatForIn | AstStatRepeat | AstStatWhile;

const LOOP_TYPES = new Set<AstStat["type"]>([
	"AstStatFor",
	"AstStatForIn",
	"AstStatRepeat",
	"AstStatWhile",
]);

export function startOf(span: LuauSpan): LuauPosition {
	return { column: span.beginColumn, line: span.beginLine };
}

export function functionsOf(statement: AstStat): Array<LuauFunction> {
	if (statement.type === "AstStatFunction") {
		const name = memberName(statement.name);
		return [{ name, func: statement.func, start: startOf(statement.location) }];
	}

	if (statement.type === "AstStatLocalFunction") {
		const { name } = statement.name;
		return [{ name, func: statement.func, start: startOf(statement.location) }];
	}

	const names = boundNames(statement);
	const found: Array<LuauFunction> = [];
	visitStatement(statement, {
		visitExprFunction: (func) => {
			found.push({ name: names.get(func), func, start: startOf(func.location) });
			// Stryker disable next-line BooleanLiteral: visitStatBlock already stops at the body, the only child that can hold a function
			return false;
		},
		visitExprTable: (table) => {
			nameRecords(table, names);
			return true;
		},
		visitStatBlock: () => false,
		visitStatIf: (node) => node === statement,
	});
	return found;
}

export function nestedBlocks(statement: AstStat): Array<AstStatBlock> {
	if (statement.type === "AstStatIf") {
		return statement.elsebody?.type === "AstStatBlock"
			? [statement.thenbody, statement.elsebody]
			: [statement.thenbody];
	}

	return isLoop(statement) ? [statement.body] : [];
}

export function entryRange(statement: AstStat): LuauRange {
	const { location } = statement;
	const [first] = functionsOf(statement);
	const isNestedOnLine =
		first !== undefined &&
		first.start.line === location.beginLine &&
		first.start.column > location.beginColumn;
	return {
		from: startOf(location),
		until: isNestedOnLine
			? first.start
			: { column: location.endColumn, line: location.endLine },
	};
}

function memberName(expression: AstExpr): string | undefined {
	if (expression.type === "AstExprIndexName") {
		return expression.index;
	}

	if (expression.type === "AstExprLocal") {
		return expression.local.name;
	}

	return expression.type === "AstExprGlobal" ? expression.global : undefined;
}

function bareFunction(expression: AstExpr | undefined): AstExprFunction | undefined {
	let current = expression;
	while (current?.type === "AstExprGroup" || current?.type === "AstExprTypeAssertion") {
		current = current.expr;
	}

	return current?.type === "AstExprFunction" ? current : undefined;
}

function bindingsOf(
	statement: AstStat,
): Array<{ name: string | undefined; value: AstExpr | undefined }> {
	if (statement.type === "AstStatLocal") {
		return statement.vars.map((local, index) => {
			return { name: local.name, value: statement.values[index] };
		});
	}

	if (statement.type === "AstStatAssign") {
		return statement.vars.map((variable, index) => {
			return { name: memberName(variable), value: statement.values[index] };
		});
	}

	return [];
}

function boundNames(statement: AstStat): Map<AstExprFunction, string | undefined> {
	const names = new Map<AstExprFunction, string | undefined>();
	for (const { name, value } of bindingsOf(statement)) {
		const func = bareFunction(value);
		if (func !== undefined) {
			names.set(func, name);
		}
	}

	return names;
}

function nameRecords(table: AstExprTable, names: Map<AstExprFunction, string | undefined>): void {
	for (const item of table.items) {
		const func = bareFunction(item.value);
		if (func !== undefined && item.key?.type === "AstExprConstantString") {
			names.set(func, item.key.value);
		}
	}
}

function isLoop(statement: AstStat): statement is LuauLoop {
	return LOOP_TYPES.has(statement.type);
}
