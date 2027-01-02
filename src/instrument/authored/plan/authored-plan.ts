import type { Node } from "@oxc-project/types";

import { planBranches } from "../branch/plan.ts";
import type { AuthoredPlan, PlanNode } from "./plan-node.ts";
import { sourcePositions } from "./plan-node.ts";
import { functionName, isFunctionType, keyName, memberStart, roleOf } from "./ts-constructs.ts";
import type { SourceRange } from "./ts-tree.ts";
import { readTsTree } from "./ts-tree.ts";

interface MutablePlanNode extends PlanNode {
	id: number | undefined;
	alternate: PlanNode | undefined;
	children: Array<PlanNode>;
}

interface PlanBuilder {
	readonly childrenOf: (node: Node) => ReadonlyArray<Node>;
	readonly functions: Array<PlanNode>;
	readonly ignoredRanges: ReadonlyArray<SourceRange>;
	readonly statements: Array<PlanNode>;
}

interface VisitContext {
	builder: PlanBuilder;
	parent: PlanNode;
}

interface NodeFields extends Partial<PlanNode> {
	readonly node: Node;
}

export function planAuthoredItems(source: string): AuthoredPlan {
	const { childrenOf, ignoredRanges, program } = readTsTree(source);
	const builder = {
		childrenOf,
		functions: [],
		ignoredRanges,
		statements: [],
	} satisfies PlanBuilder;
	const root = createNode({
		construct: "Program",
		end: program.end,
		kind: "wrapper",
		parent: undefined,
		start: program.start,
	});

	visitChildren(program, { builder, parent: root });

	return {
		...sourcePositions(source),
		...planBranches({ childrenOf, ignoredRanges, program, root }),
		functions: builder.functions,
		root,
		statements: builder.statements,
	};
}

function createNode(
	fields: Partial<PlanNode> & Pick<PlanNode, "construct" | "end" | "kind" | "parent" | "start">,
): MutablePlanNode {
	return {
		id: undefined,
		name: undefined,
		alternate: undefined,
		bodyStart: fields.end,
		children: [],
		hasPrologue: false,
		headStart: fields.start,
		ignored: false,
		isStatic: false,
		...fields,
	};
}

function isIgnored(node: Node, { builder, parent }: VisitContext): boolean {
	return (
		parent.ignored ||
		builder.ignoredRanges.some((range) => range.start <= node.start && node.end <= range.end)
	);
}

function addCounted(node: MutablePlanNode, list: Array<PlanNode>): void {
	if (node.ignored) {
		return;
	}

	node.id = list.length + 1;
	list.push(node);
}

function addNode(
	context: VisitContext,
	{ node, ...fields }: NodeFields & Pick<PlanNode, "kind">,
): MutablePlanNode {
	const planNode = createNode({
		construct: node.type,
		end: node.end,
		ignored: isIgnored(node, context),
		parent: context.parent,
		start: node.start,
		...fields,
	});
	context.parent.children.push(planNode);
	return planNode;
}

function addStatement(context: VisitContext, fields: NodeFields): MutablePlanNode {
	const planNode = addNode(context, { ...fields, kind: "statement" });
	addCounted(planNode, context.builder.statements);
	return planNode;
}

function visitChildren(node: Node, context: VisitContext): void {
	for (const child of context.builder.childrenOf(node)) {
		visitNode(child, context);
	}
}

function visitStatement(node: Node, context: VisitContext): void {
	const planNode = addStatement(context, { node });
	const inner = { ...context, parent: planNode };
	for (const child of context.builder.childrenOf(node)) {
		if (
			node.type === "ForStatement" &&
			child === node.init &&
			child.type === "VariableDeclaration"
		) {
			for (const declarator of child.declarations) {
				visitChildren(declarator, inner);
			}
		} else {
			visitNode(child, inner);
		}
	}

	if (node.type === "IfStatement" && node.alternate?.type === "IfStatement") {
		const alternateStart = node.alternate.start;
		planNode.alternate = planNode.children.find((child) => child.start === alternateStart);
	}
}

function visitWrapper(node: Node, context: VisitContext): void {
	const planNode = addNode(context, { kind: "wrapper", node });
	visitChildren(node, { ...context, parent: planNode });
}

function visitFunction(
	node: Node,
	context: VisitContext & { headStart?: number; name?: string | undefined },
): void {
	if (
		(node.type !== "ArrowFunctionExpression" &&
			node.type !== "FunctionDeclaration" &&
			node.type !== "FunctionExpression") ||
		node.body === null
	) {
		return;
	}

	const { parent } = context;
	const isExported = parent.kind === "wrapper" && parent.construct.startsWith("Export");
	const headStart = context.headStart ?? (isExported ? parent.start : node.start);
	const planNode = addNode(context, {
		name: functionName(node) ?? context.name,
		bodyStart: node.body.start,
		hasPrologue: node.params.some((parameter) => parameter.type !== "Identifier"),
		headStart,
		kind: "function",
		node,
		start: Math.min(node.start, headStart),
	});
	addCounted(planNode, context.builder.functions);
	visitChildren(node, { builder: context.builder, parent: planNode });
}

function visitClass(
	node: Extract<Node, { type: "ClassDeclaration" | "ClassExpression" }>,
	context: VisitContext,
): void {
	const planNode = addNode(context, { name: node.id?.name, kind: "class", node });
	const inner = { ...context, parent: planNode };
	if (node.superClass !== null) {
		visitNode(node.superClass, inner);
	}

	for (const member of node.body.body) {
		visitMember(member, inner);
	}
}

function visitMember(member: Node, context: VisitContext): void {
	if (member.type === "MethodDefinition") {
		visitFunction(member.value, {
			...context,
			name: keyName(member),
			headStart: memberStart(member),
		});
		return;
	}

	if (member.type === "PropertyDefinition") {
		visitField(member, context);
		return;
	}

	if (member.type === "StaticBlock") {
		visitWrapper(member, context);
	}
}

function visitField(member: Node, context: VisitContext): void {
	if (member.type !== "PropertyDefinition" || member.value === null) {
		return;
	}

	const planNode = addStatement(context, {
		name: keyName(member),
		isStatic: member.static,
		node: member,
		start: memberStart(member),
	});
	const inner = { ...context, parent: planNode };
	if (isFunctionType(member.value)) {
		visitFunction(member.value, { ...inner, name: planNode.name });
	} else {
		visitNode(member.value, inner);
	}
}

function visitDeclarator(node: Node, context: VisitContext): void {
	if (node.type !== "VariableDeclarator" || node.init === null) {
		return;
	}

	const planNode = addStatement(context, {
		name: node.id.type === "Identifier" ? node.id.name : undefined,
		node,
	});
	const inner = { ...context, parent: planNode };
	for (const child of context.builder.childrenOf(node)) {
		if (isFunctionType(child)) {
			visitFunction(child, { ...inner, name: planNode.name });
		} else {
			visitNode(child, inner);
		}
	}
}

function visitProperty(node: Extract<Node, { type: "Property" }>, context: VisitContext): void {
	if (isFunctionType(node.value)) {
		visitNode(node.key, context);
		visitFunction(node.value, {
			...context,
			name: keyName(node),
			headStart: node.start,
		});
		return;
	}

	visitChildren(node, context);
}

function visitNode(node: Node, context: VisitContext): void {
	switch (roleOf(node)) {
		case "erased": {
			break;
		}
		case "nested": {
			visitDeclaration(node, context);
			break;
		}
		case "statement": {
			visitStatement(node, context);
			break;
		}
		case "wrapper": {
			visitWrapper(node, context);
			break;
		}
	}
}

function visitDeclaration(node: Node, context: VisitContext): void {
	if (isFunctionType(node)) {
		visitFunction(node, context);
		return;
	}

	if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
		visitClass(node, context);
		return;
	}

	if (node.type === "VariableDeclarator") {
		visitDeclarator(node, context);
		return;
	}

	if (node.type === "Property") {
		visitProperty(node, context);
		return;
	}

	visitChildren(node, context);
}
