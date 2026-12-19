import type {
	AstExpr,
	AstExprLocal,
	AstStat,
	AstStatBlock,
	AstStatIf,
} from "@isentinel/luau-ast/ast";

export interface GuardTest {
	readonly isNegated: boolean;
	readonly subject: string;
	readonly test: "nil" | "present" | "truthy";
}

export function soleItem<T>(items: ReadonlyArray<T>): T | undefined {
	return items.length === 1 ? items[0] : undefined;
}

export function ungrouped(expression: AstExpr): AstExpr {
	let current = expression;
	while (current.type === "AstExprGroup" || current.type === "AstExprTypeAssertion") {
		current = current.expr;
	}

	return current;
}

export function localName(expression: AstExpr): string | undefined {
	const inner = ungrouped(expression);
	return inner.type === "AstExprLocal" ? inner.local.name : undefined;
}

export function chainOperands(expression: AstExpr, op: "And" | "Or"): Array<AstExpr> {
	const inner = ungrouped(expression);
	if (inner.type === "AstExprBinary" && inner.op === op) {
		return [...chainOperands(inner.left, op), inner.right];
	}

	return [expression];
}

export function truthinessSubject(expression: AstExpr): string | undefined {
	const inner = ungrouped(expression);
	const isChain = inner.type === "AstExprBinary" && inner.op === "And";
	const local = ungrouped(isChain ? inner.right : inner);
	const checks = isChain ? chainOperands(inner.left, "And") : [];
	return local.type === "AstExprLocal" && checks.every((check) => isTruthinessCheck(check, local))
		? local.local.name
		: undefined;
}

export function guardOf(condition: AstExpr): GuardTest | undefined {
	const inner = ungrouped(condition);
	if (inner.type === "AstExprUnary" && inner.op === "Not") {
		const negated = guardOf(inner.expr);
		return negated?.test === "truthy" ? { ...negated, isNegated: true } : undefined;
	}

	if (
		inner.type === "AstExprBinary" &&
		(inner.op === "CompareEq" || inner.op === "CompareNe") &&
		ungrouped(inner.right).type === "AstExprConstantNil"
	) {
		const subject = nameOf(inner.left);
		return subject === undefined
			? undefined
			: { isNegated: false, subject, test: inner.op === "CompareEq" ? "nil" : "present" };
	}

	const subject = truthinessSubject(inner);
	return subject === undefined ? undefined : { isNegated: false, subject, test: "truthy" };
}

export function precedingInit(
	{ block, index }: { block: AstStatBlock | undefined; index: number },
	subject: string,
): AstExpr | undefined {
	const previous = block?.body[index - 1];
	if (previous?.type === "AstStatLocal") {
		return soleItem(previous.vars)?.name === subject ? previous.values[0] : undefined;
	}

	if (previous?.type !== "AstStatAssign") {
		return undefined;
	}

	const target = soleItem(previous.vars);
	return target !== undefined && localName(target) === subject ? previous.values[0] : undefined;
}

export function initialValue(statement: AstStat): undefined | { subject: string; value: AstExpr } {
	if (statement.type === "AstStatLocal") {
		const local = soleItem(statement.vars);
		const value = soleItem(statement.values);
		return local === undefined || value === undefined
			? undefined
			: { subject: local.name, value };
	}

	return statement.type === "AstStatAssign" ? assignedValue(statement) : undefined;
}

export function lastValueOf(block: AstStatBlock, subject: string): AstExpr | undefined {
	return block.body
		.map((statement) => {
			return statement.type === "AstStatAssign" ? assignedValue(statement) : undefined;
		})
		.findLast((assignment) => assignment?.subject === subject)?.value;
}

export function lastAssignment(block: AstStatBlock, subject: string): AstStat | undefined {
	const last = block.body.at(-1);
	if (last?.type !== "AstStatAssign") {
		return undefined;
	}

	const target = soleItem(last.vars);
	return target !== undefined && nameOf(target) === subject ? last : undefined;
}

export function storesOnlyWhenAssigned(
	{
		placed,
		statement,
	}: { placed: { block: AstStatBlock | undefined; index: number }; statement: AstStatIf },
	subject: string,
): boolean {
	const read = precedingInit(placed, subject);
	const last = statement.thenbody.body.at(-1);
	if (read === undefined || last?.type !== "AstStatAssign") {
		return false;
	}

	const target = soleItem(last.vars);
	const value = soleItem(last.values);
	const stored = target === undefined ? undefined : nameOf(target);
	return (
		stored !== undefined &&
		stored === nameOf(read) &&
		value !== undefined &&
		localName(value) === subject
	);
}

export function ternaryElse({ elsebody, thenbody }: AstStatIf): AstStatBlock | undefined {
	const target = assignedLocal(thenbody);
	return target !== undefined &&
		elsebody?.type === "AstStatBlock" &&
		assignedLocal(elsebody) === target
		? elsebody
		: undefined;
}

function sameLocal(expression: AstExpr, local: AstExprLocal): boolean {
	return localName(expression) === local.local.name;
}

function isTruthinessCheck(operand: AstExpr, local: AstExprLocal): boolean {
	const inner = ungrouped(operand);
	if (inner.type !== "AstExprBinary" || !sameLocal(inner.left, local)) {
		return false;
	}

	const right = ungrouped(inner.right);
	if (inner.op === "CompareEq") {
		return sameLocal(right, local);
	}

	return (
		inner.op === "CompareNe" &&
		((right.type === "AstExprConstantNumber" && right.value === 0) ||
			(right.type === "AstExprConstantString" && right.value === ""))
	);
}

function nameOf(expression: AstExpr): string | undefined {
	const inner = ungrouped(expression);
	if (inner.type === "AstExprLocal") {
		return inner.local.name;
	}

	if (inner.type === "AstExprIndexName") {
		const receiver = nameOf(inner.expr);
		return receiver === undefined ? undefined : `${receiver}.${inner.index}`;
	}

	if (inner.type === "AstExprIndexExpr") {
		const receiver = nameOf(inner.expr);
		const key = localName(inner.index);
		return receiver === undefined || key === undefined ? undefined : `${receiver}[${key}]`;
	}

	return undefined;
}

function assignedValue(
	statement: Extract<AstStat, { type: "AstStatAssign" }>,
): undefined | { subject: string; value: AstExpr } {
	const target = soleItem(statement.vars);
	const subject = target === undefined ? undefined : localName(target);
	const value = soleItem(statement.values);
	return subject === undefined || value === undefined ? undefined : { subject, value };
}

function assignedLocal(block: AstStatBlock): string | undefined {
	const last = block.body.at(-1);
	const target = last?.type === "AstStatAssign" ? soleItem(last.vars) : undefined;
	return target === undefined ? undefined : localName(target);
}
