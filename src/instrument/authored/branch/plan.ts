import type { Node } from "@oxc-project/types";

import type { PlanNode } from "../plan/plan-node.ts";
import { innermostAt } from "../plan/plan-node.ts";
import type { SourceRange } from "../plan/ts-tree.ts";
import type { BranchPlan, BranchRequest, PlanArm, PlanBranch } from "./plan-types.ts";

type NodeOf<T extends Node["type"]> = Extract<Node, { type: T }>;

type ArmSeed = Pick<PlanArm, "end" | "role" | "start">;

type BranchSeed = PlanBranch extends infer B
	? B extends PlanBranch
		? Pick<B, "kind" | "node"> & { readonly arms: ReadonlyArray<ArmSeed> }
		: never
	: never;

type MutableBranch = PlanBranch & { id: number | undefined };

interface BranchContext {
	readonly branches: Array<MutableBranch>;
	readonly childrenOf: (node: Node) => ReadonlyArray<Node>;
	readonly ignoredRanges: ReadonlyArray<SourceRange>;
	readonly requests: Array<BranchRequest>;
	readonly root: PlanNode;
}

const LOGICAL_ASSIGNMENTS: ReadonlySet<string> = new Set(["&&=", "??=", "||="]);

type Transparent = NodeOf<
	| "ParenthesizedExpression"
	| "TSAsExpression"
	| "TSNonNullExpression"
	| "TSSatisfiesExpression"
	| "TSTypeAssertion"
>;

export function planBranches(input: {
	childrenOf: (node: Node) => ReadonlyArray<Node>;
	ignoredRanges: ReadonlyArray<SourceRange>;
	program: Node;
	root: PlanNode;
}): BranchPlan {
	const context: BranchContext = {
		branches: [],
		childrenOf: input.childrenOf,
		ignoredRanges: input.ignoredRanges,
		requests: [],
		root: input.root,
	};
	visit(input.program, context);

	const counted = context.branches
		.filter((branch) => !branch.ignored && branch.arms.some((arm) => !arm.ignored))
		.toSorted((left, right) => left.start - right.start);
	for (const [index, branch] of counted.entries()) {
		branch.id = index + 1;
	}

	return { branches: counted, requests: context.requests };
}

export function unwrapped(node: Node): Node {
	let current = node;
	while (isTransparent(current)) {
		current = current.expression;
	}

	return current;
}

function isTransparent(node: Node): node is Transparent {
	return (
		node.type === "ParenthesizedExpression" ||
		node.type === "TSAsExpression" ||
		node.type === "TSNonNullExpression" ||
		node.type === "TSSatisfiesExpression" ||
		node.type === "TSTypeAssertion"
	);
}

function ownerAt(root: PlanNode, offset: number): PlanNode {
	let node: PlanNode | undefined = innermostAt(root, offset);
	while (node !== undefined && node.kind !== "statement" && node.kind !== "function") {
		node = node.parent;
	}

	return node ?? root;
}

function isInRanges(ranges: ReadonlyArray<SourceRange>, { end, start }: SourceRange): boolean {
	return ranges.some((range) => range.start <= start && end <= range.end);
}

function addBranch(context: BranchContext, seed: BranchSeed): PlanBranch {
	const { node } = seed;
	const owner = ownerAt(context.root, node.start);
	const branch = {
		...seed,
		id: undefined,
		arms: seed.arms.map((arm) => {
			return { ...arm, ignored: isInRanges(context.ignoredRanges, arm) };
		}),
		construct: node.type,
		end: node.end,
		ignored: owner.ignored || isInRanges(context.ignoredRanges, node),
		start: node.start,
	} satisfies MutableBranch;
	context.branches.push(branch);
	return branch;
}

function request(
	context: BranchContext,
	{ branch, node, step }: { branch: PlanBranch; node: Node; step: number },
): void {
	context.requests.push({ branch, node, owner: ownerAt(context.root, node.start), step });
}

function visitAll(nodes: ReadonlyArray<Node | null | undefined>, context: BranchContext): void {
	for (const node of nodes) {
		if (node !== null && node !== undefined) {
			visit(node, context);
		}
	}
}

function chainOperands(node: Node, operator: string): Array<Node> {
	const inner = unwrapped(node);
	if (inner.type === "LogicalExpression" && inner.operator === operator) {
		return [...chainOperands(inner.left, operator), inner.right];
	}

	return [node];
}

function visitLogical(node: NodeOf<"LogicalExpression">, context: BranchContext): void {
	const operands = chainOperands(node, node.operator);
	const branch = addBranch(context, {
		arms: operands.map((operand) => {
			return { end: operand.end, role: "operand", start: operand.start };
		}),
		kind: node.operator === "??" ? "nullish" : "binary-expr",
		node,
	});
	for (const [index, operand] of operands.entries()) {
		visit(operand, context);
		const next = operands[index + 1];
		if (next !== undefined) {
			request(context, { branch, node: next, step: index + 1 });
		}
	}
}

function ifChain(node: NodeOf<"IfStatement">): {
	alternate: Node | null;
	last: NodeOf<"IfStatement">;
	members: Array<NodeOf<"IfStatement">>;
} {
	const members = [node];
	let last = node;
	while (last.alternate?.type === "IfStatement") {
		last = last.alternate;
		members.push(last);
	}

	return { alternate: last.alternate, last, members };
}

function visitIf(node: NodeOf<"IfStatement">, context: BranchContext): void {
	const { alternate, last, members } = ifChain(node);
	const arms: Array<ArmSeed> = members.map(({ consequent }) => {
		return { end: consequent.end, role: "then", start: consequent.start };
	});
	arms.push(
		alternate === null
			? { end: last.end, role: "implicit-else", start: last.end }
			: { end: alternate.end, role: "else", start: alternate.start },
	);
	const branch = addBranch(context, { arms, kind: "if", node });
	for (const [index, member] of members.entries()) {
		visit(member.test, context);
		request(context, { branch, node: member, step: index });
		visit(member.consequent, context);
	}

	visitAll([alternate], context);
}

function visitOptional(
	{ node, receiver }: { node: NodeOf<"CallExpression" | "MemberExpression">; receiver: Node },
	context: BranchContext,
): void {
	visit(receiver, context);
	if (node.optional) {
		const branch = addBranch(context, {
			arms: [
				{ end: receiver.end, role: "nil", start: receiver.start },
				{ end: node.end, role: "present", start: receiver.end },
			],
			kind: "optional",
			node,
		});
		request(context, { branch, node, step: 0 });
	}
}

function visitAssignment(node: NodeOf<"AssignmentExpression">, context: BranchContext): void {
	if (!LOGICAL_ASSIGNMENTS.has(node.operator)) {
		visitAll(context.childrenOf(node), context);
		return;
	}

	const { left, right } = node;
	if (left.type === "MemberExpression") {
		visitAll([left.object, left.computed ? left.property : undefined], context);
	}

	const branch = addBranch(context, {
		arms: [
			{ end: left.end, role: "retained", start: left.start },
			{ end: right.end, role: "assigned", start: right.start },
		],
		kind: "logical-assignment",
		node,
	});
	request(context, { branch, node, step: 0 });
	visit(right, context);
}

function visitDefault(node: NodeOf<"AssignmentPattern">, context: BranchContext): void {
	const branch = addBranch(context, {
		arms: [
			{ end: node.left.end, role: "supplied", start: node.left.start },
			{ end: node.right.end, role: "default", start: node.right.start },
		],
		kind: "default-arg",
		node,
	});
	request(context, { branch, node, step: 0 });
	visit(node.right, context);
	visit(node.left, context);
}

function visitSwitch(node: NodeOf<"SwitchStatement">, context: BranchContext): void {
	visit(node.discriminant, context);
	const branch = addBranch(context, {
		arms: node.cases.map((clause): ArmSeed => {
			return clause.test === null
				? { end: clause.end, role: "default", start: clause.start }
				: { end: clause.test.end, role: "case", start: clause.test.start };
		}),
		kind: "switch",
		node,
	});
	request(context, { branch, node, step: 0 });
	for (const clause of node.cases) {
		visitAll([clause.test, ...clause.consequent], context);
	}
}

function visitConditional(node: NodeOf<"ConditionalExpression">, context: BranchContext): void {
	visit(node.test, context);
	const branch = addBranch(context, {
		arms: [
			{ end: node.consequent.end, role: "consequent", start: node.consequent.start },
			{ end: node.alternate.end, role: "alternate", start: node.alternate.start },
		],
		kind: "cond-expr",
		node,
	});
	request(context, { branch, node, step: 0 });
	visitAll([node.consequent, node.alternate], context);
}

function visitDecision(node: Node, context: BranchContext): boolean {
	if (node.type === "AssignmentExpression") {
		visitAssignment(node, context);
		return true;
	}

	if (node.type === "AssignmentPattern") {
		visitDefault(node, context);
		return true;
	}

	if (node.type === "ConditionalExpression") {
		visitConditional(node, context);
		return true;
	}

	if (node.type === "LogicalExpression") {
		visitLogical(node, context);
		return true;
	}

	return false;
}

function visitAccess(node: Node, context: BranchContext): boolean {
	if (node.type === "CallExpression") {
		visitOptional({ node, receiver: node.callee }, context);
		visitAll(node.arguments, context);
		return true;
	}

	if (node.type === "MemberExpression") {
		visitOptional({ node, receiver: node.object }, context);
		visitAll([node.computed ? node.property : undefined], context);
		return true;
	}

	return false;
}

function visitStatement(node: Node, context: BranchContext): boolean {
	if (node.type === "ForStatement") {
		visitAll([node.init, node.update, node.test, node.body], context);
		return true;
	}

	if (node.type === "VariableDeclarator") {
		visitAll([node.init, node.id], context);
		return true;
	}

	if (node.type === "IfStatement") {
		visitIf(node, context);
		return true;
	}

	if (node.type === "SwitchStatement") {
		visitSwitch(node, context);
		return true;
	}

	return false;
}

function visit(node: Node, context: BranchContext): void {
	if (
		!visitDecision(node, context) &&
		!visitAccess(node, context) &&
		!visitStatement(node, context)
	) {
		visitAll(context.childrenOf(node), context);
	}
}
