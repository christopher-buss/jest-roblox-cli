import type { AstStat } from "@isentinel/luau-ast/ast";

import type { PlanNode } from "../plan/plan-node.ts";
import { entryRange } from "./luau-statements.ts";
import type { SourceLookup } from "./source-lookup.ts";

export interface PathState {
	readonly active: Set<PlanNode>;
	readonly closed: Set<PlanNode>;
	readonly mayHaveRun: Set<PlanNode>;
	readonly scope: PlanNode;
}

const PREREQUISITE_TYPES = new Set<AstStat["type"]>([
	"AstStatFor",
	"AstStatForIn",
	"AstStatIf",
	"AstStatLocal",
	"AstStatWhile",
]);

export function statementTarget(
	lookup: Pick<SourceLookup, "targetAt">,
	{
		following,
		isBodyTop,
		state,
		statement,
	}: {
		following: ReadonlyArray<AstStat>;
		isBodyTop: boolean;
		state: PathState;
		statement: AstStat;
	},
): PlanNode {
	const { declarations, node } = lookup.targetAt(entryRange(statement));
	if (declarations !== undefined) {
		return nextDeclarator(declarations, { state, statement }) ?? state.scope;
	}

	if (
		node === undefined &&
		state.scope.alternate !== undefined &&
		statement.type === "AstStatIf"
	) {
		return state.scope.alternate;
	}

	const scope = node ?? state.scope;
	const field =
		assignedField(statement, scope) ??
		(node === undefined && isPrerequisite(statement)
			? upcomingField(lookup, { following, scope })
			: undefined);
	if (field !== undefined) {
		return field;
	}

	return (
		(node === undefined && isBodyTop && !scope.hasPrologue
			? soleBodyStatement(scope)
			: undefined) ?? scope
	);
}

function nextDeclarator(
	declarations: PlanNode,
	{ state, statement }: { state: PathState; statement: AstStat },
): PlanNode | undefined {
	const open = declarations.children.find((child) => !state.closed.has(child));
	if (
		open !== undefined &&
		statement.type === "AstStatLocal" &&
		statement.vars.some((local) => local.name === open.name)
	) {
		state.closed.add(open);
	}

	return open;
}

function unwrapped(nodes: ReadonlyArray<PlanNode>): Array<PlanNode> {
	return nodes.flatMap((node) => (node.kind === "wrapper" ? unwrapped(node.children) : [node]));
}

function soleBodyStatement(scope: PlanNode): PlanNode | undefined {
	const children = unwrapped(scope.children);
	const [only] = children;
	return children.length === 1 && only?.kind === "statement" ? only : undefined;
}

function contextOf({ parent }: PlanNode): PlanNode | undefined {
	return parent?.kind === "wrapper" ? contextOf(parent) : parent;
}

function enclosingClass(scope: PlanNode): PlanNode | undefined {
	if (scope.kind === "class") {
		return scope;
	}

	const parent = contextOf(scope);
	return scope.kind === "function" && scope.name === "constructor" && parent?.kind === "class"
		? parent
		: undefined;
}

function assignedField(statement: AstStat, scope: PlanNode): PlanNode | undefined {
	const owner = enclosingClass(scope);
	if (owner === undefined || statement.type !== "AstStatAssign" || statement.vars.length !== 1) {
		return undefined;
	}

	const [target] = statement.vars;
	if (target?.type !== "AstExprIndexName") {
		return undefined;
	}

	const receiver = target.expr;
	const isInstance = receiver.type === "AstExprLocal" && receiver.local.name === "self";
	const fields = owner.children.filter((child) => {
		return (
			child.construct === "PropertyDefinition" &&
			child.name === target.index &&
			child.isStatic !== isInstance
		);
	});
	const [field] = fields;
	return fields.length === 1 ? field : undefined;
}

function isSuperCall(statement: AstStat): boolean {
	return (
		statement.type === "AstStatExpr" &&
		statement.expr.type === "AstExprCall" &&
		statement.expr.func.type === "AstExprIndexName" &&
		statement.expr.func.index === "constructor"
	);
}

function isPrerequisite(statement: AstStat): boolean {
	if (statement.type === "AstStatAssign") {
		return statement.vars.every((variable) => variable.type === "AstExprLocal");
	}

	if (statement.type === "AstStatCompoundAssign") {
		return statement.var.type === "AstExprLocal";
	}

	if (statement.type === "AstStatExpr") {
		return !isSuperCall(statement);
	}

	return PREREQUISITE_TYPES.has(statement.type);
}

function upcomingField(
	lookup: Pick<SourceLookup, "targetAt">,
	{ following, scope }: { following: ReadonlyArray<AstStat>; scope: PlanNode },
): PlanNode | undefined {
	for (const next of following) {
		const field = assignedField(next, scope);
		if (field !== undefined) {
			return field;
		}

		if (!isPrerequisite(next) || lookup.targetAt(entryRange(next)).node !== undefined) {
			return undefined;
		}
	}

	return undefined;
}
