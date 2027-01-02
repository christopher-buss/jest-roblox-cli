import type { AstExpr, AstStat, AstStatIf, AstStatRepeat } from "@isentinel/luau-ast/ast";

import { chainOperands, localName, soleItem, ungrouped } from "./luau-shapes.ts";

export type Comparison = Extract<AstExpr, { type: "AstExprBinary" }>;

export interface EmittedSwitch {
	comparisons: Array<{ caseIf: AstStatIf; expr: Comparison }>;
	defaultGuard: AstStatIf | undefined;
	isIndexed: boolean;
	lastCaseIndex: number;
}

interface Reading {
	readonly discriminant: string;
	readonly found: EmittedSwitch;
	readonly owns: (statement: AstStat) => boolean;
}

export function readEmittedSwitch(
	repeat: AstStatRepeat,
	{ discriminant, owns }: { discriminant: string; owns: (statement: AstStat) => boolean },
): EmittedSwitch {
	const found = emptySwitch();
	readIfs({ discriminant, found, owns }, { isTop: true, statements: repeat.body.body });
	return found;
}

function emptySwitch(): EmittedSwitch {
	return { comparisons: [], defaultGuard: undefined, isIndexed: false, lastCaseIndex: -1 };
}

function isIndexGuard(condition: AstExpr, discriminant: string): boolean {
	const inner = ungrouped(condition);
	if (inner.type !== "AstExprBinary" || inner.op !== "CompareEq") {
		return false;
	}

	const name = localName(inner.left);
	const right = ungrouped(inner.right);
	return (
		name !== undefined &&
		name !== discriminant &&
		right.type === "AstExprUnary" &&
		right.op === "Minus" &&
		right.expr.type === "AstExprConstantNumber" &&
		right.expr.value === 1
	);
}

function comparisonsIn(statement: AstStatIf, discriminant: string): Array<Comparison> {
	return chainOperands(statement.condition, "Or").flatMap((operand) => {
		const inner = ungrouped(operand);
		return inner.type === "AstExprBinary" &&
			inner.op === "CompareEq" &&
			localName(inner.left) === discriminant
			? [inner]
			: [];
	});
}

function readIf(
	reading: Reading,
	{ index, isTop, statement }: { index: number; isTop: boolean; statement: AstStatIf },
): void {
	const { found } = reading;
	if (isIndexGuard(statement.condition, reading.discriminant)) {
		found.isIndexed = true;
		if (soleItem(statement.thenbody.body)?.type === "AstStatAssign") {
			found.defaultGuard = statement;
		} else {
			readIfs(reading, { isTop: false, statements: statement.thenbody.body });
		}

		return;
	}

	const comparisons = comparisonsIn(statement, reading.discriminant);
	found.comparisons.push(...comparisons.map((expr) => ({ caseIf: statement, expr })));
	if (isTop && comparisons.length > 0) {
		found.lastCaseIndex = index;
	}
}

function readIfs(
	reading: Reading,
	{ isTop, statements }: { isTop: boolean; statements: ReadonlyArray<AstStat> },
): void {
	for (const [index, statement] of statements.entries()) {
		if (statement.type === "AstStatIf" && reading.owns(statement)) {
			readIf(reading, { index, isTop, statement });
		}
	}
}
