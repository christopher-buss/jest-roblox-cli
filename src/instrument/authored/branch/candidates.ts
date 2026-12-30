import type {
	AstExpr,
	AstExprIfElse,
	AstStat,
	AstStatBlock,
	AstStatIf,
	AstStatRepeat,
} from "@isentinel/luau-ast/ast";

import type { PlanNode } from "../plan/plan-node.ts";
import type { GuardTest } from "./luau-shapes.ts";
import { chainOperands, guardOf, truthinessSubject } from "./luau-shapes.ts";

export interface PlacedStatement {
	readonly block: AstStatBlock | undefined;
	readonly index: number;
	readonly statement: AstStat;
	readonly target: PlanNode;
}

export interface GuardedIf extends StatIf {
	readonly guard: GuardTest;
}

export type Candidate =
	| StatIf
	| { readonly expr: AstExprIfElse; readonly kind: "expr-if"; readonly placed: PlacedStatement }
	| {
			readonly kind: "chain";
			readonly op: "And" | "Or";
			readonly operands: ReadonlyArray<AstExpr>;
			readonly placed: PlacedStatement;
	  }
	| {
			readonly kind: "repeat";
			readonly placed: PlacedStatement;
			readonly statement: AstStatRepeat;
	  };

interface StatIf {
	readonly guard: GuardTest | undefined;
	readonly kind: "stat-if";
	readonly placed: PlacedStatement;
	readonly statement: AstStatIf;
}

type ChainExpr = Extract<AstExpr, { type: "AstExprBinary" }> & { op: "And" | "Or" };

export function candidateStreams(
	placed: ReadonlyArray<PlacedStatement>,
): Map<PlanNode, Array<Candidate>> {
	const streams = new Map<PlanNode, Array<Candidate>>();
	for (const entry of placed) {
		const stream = streams.getOrInsert(entry.target, []);
		stream.push(...statementCandidates(entry));
	}

	return streams;
}

export function guardedIf(
	candidate: Candidate,
	wanted: Partial<Pick<GuardTest, "isNegated" | "subject">> & Pick<GuardTest, "test">,
): GuardedIf | undefined {
	if (candidate.kind !== "stat-if" || candidate.statement.elsebody !== undefined) {
		return undefined;
	}

	const { guard } = candidate;
	const isMatch =
		guard?.test === wanted.test &&
		(wanted.isNegated === undefined || guard.isNegated === wanted.isNegated) &&
		(wanted.subject === undefined || guard.subject === wanted.subject);
	return isMatch ? { ...candidate, guard } : undefined;
}

function valueExpressions(statement: AstStat): ReadonlyArray<AstExpr> | undefined {
	if (statement.type === "AstStatAssign") {
		return [...statement.vars, ...statement.values];
	}

	if (statement.type === "AstStatCompoundAssign") {
		return [statement.var, statement.value];
	}

	if (statement.type === "AstStatExpr") {
		return [statement.expr];
	}

	if (statement.type === "AstStatLocal" || statement.type === "AstStatForIn") {
		return statement.values;
	}

	return statement.type === "AstStatReturn" ? statement.list : undefined;
}

function controlExpressions(statement: AstStat): ReadonlyArray<AstExpr> {
	if (statement.type === "AstStatFor") {
		return [
			statement.from,
			statement.to,
			...(statement.step === undefined ? [] : [statement.step]),
		];
	}

	return statement.type === "AstStatIf" || statement.type === "AstStatWhile"
		? [statement.condition]
		: [];
}

function decisionOf(placed: PlacedStatement): Array<Candidate> {
	const { statement } = placed;
	if (statement.type === "AstStatIf") {
		return [{ guard: guardOf(statement.condition), kind: "stat-if", placed, statement }];
	}

	return statement.type === "AstStatRepeat" ? [{ kind: "repeat", placed, statement }] : [];
}

function statementCandidates(placed: PlacedStatement): Array<Candidate> {
	const expressions = valueExpressions(placed.statement) ?? controlExpressions(placed.statement);
	return [
		...expressions.flatMap((expression) => collect(expression, placed)),
		...decisionOf(placed),
	];
}

function wrappedChild(expression: AstExpr): AstExpr | undefined {
	return expression.type === "AstExprGroup" ||
		expression.type === "AstExprIndexName" ||
		expression.type === "AstExprInstantiate" ||
		expression.type === "AstExprTypeAssertion" ||
		expression.type === "AstExprUnary"
		? expression.expr
		: undefined;
}

function childrenOf(expression: AstExpr): ReadonlyArray<AstExpr> {
	if (expression.type === "AstExprBinary") {
		return [expression.left, expression.right];
	}

	if (expression.type === "AstExprCall") {
		return [expression.func, ...expression.args];
	}

	if (expression.type === "AstExprIndexExpr") {
		return [expression.expr, expression.index];
	}

	if (expression.type === "AstExprInterpString") {
		return expression.expressions;
	}

	if (expression.type === "AstExprTable") {
		return expression.items.flatMap(({ key, value }) => {
			return key === undefined ? [value] : [key, value];
		});
	}

	const inner = wrappedChild(expression);
	return inner === undefined ? [] : [inner];
}

function isChain(expression: AstExpr): expression is ChainExpr {
	return (
		expression.type === "AstExprBinary" && (expression.op === "And" || expression.op === "Or")
	);
}

function collectChain(expression: ChainExpr, placed: PlacedStatement): Array<Candidate> {
	if (truthinessSubject(expression) !== undefined) {
		return [];
	}

	const operands = chainOperands(expression, expression.op);
	return [
		...operands.slice(0, 1).flatMap((operand) => collect(operand, placed)),
		{ kind: "chain", op: expression.op, operands, placed },
		...operands.slice(1).flatMap((operand) => collect(operand, placed)),
	];
}

function collect(expression: AstExpr, placed: PlacedStatement): Array<Candidate> {
	if (isChain(expression)) {
		return collectChain(expression, placed);
	}

	if (expression.type === "AstExprIfElse") {
		return [
			...collect(expression.condition, placed),
			{ expr: expression, kind: "expr-if", placed },
			...collect(expression.trueExpr, placed),
			...collect(expression.falseExpr, placed),
		];
	}

	return childrenOf(expression).flatMap((child) => collect(child, placed));
}
