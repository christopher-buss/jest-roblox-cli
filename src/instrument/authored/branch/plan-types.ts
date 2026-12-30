import type { Node } from "@oxc-project/types";

import type { PlanNode } from "../plan/plan-node.ts";
import type { SourceRange } from "../plan/ts-tree.ts";

export interface PlanArm extends SourceRange {
	readonly ignored: boolean;
	readonly role: ArmRole;
}

export type PlanBranch =
	| BranchOf<"binary-expr", NodeOf<"LogicalExpression">>
	| BranchOf<"cond-expr", NodeOf<"ConditionalExpression">>
	| BranchOf<"default-arg", NodeOf<"AssignmentPattern">>
	| BranchOf<"if", NodeOf<"IfStatement">>
	| BranchOf<"logical-assignment", NodeOf<"AssignmentExpression">>
	| BranchOf<"nullish", NodeOf<"LogicalExpression">>
	| BranchOf<"optional", NodeOf<"CallExpression" | "MemberExpression">>
	| BranchOf<"switch", NodeOf<"SwitchStatement">>;

export type BranchOfKind<K extends BranchKind> = Extract<PlanBranch, { kind: K }>;

export interface BranchRequest {
	readonly branch: PlanBranch;
	readonly node: Node;
	readonly owner: PlanNode;
	readonly step: number;
}

export type RequestOf<K extends BranchKind> = BranchRequest & { readonly branch: BranchOfKind<K> };

export interface BranchPlan {
	readonly branches: ReadonlyArray<PlanBranch>;
	readonly requests: ReadonlyArray<BranchRequest>;
}

type ArmRole =
	| "alternate"
	| "assigned"
	| "case"
	| "consequent"
	| "default"
	| "else"
	| "implicit-else"
	| "nil"
	| "operand"
	| "present"
	| "retained"
	| "supplied"
	| "then";

type NodeOf<T extends Node["type"]> = Extract<Node, { type: T }>;

interface BranchBase extends SourceRange {
	readonly id: number | undefined;
	readonly arms: ReadonlyArray<PlanArm>;
	readonly construct: string;
	readonly ignored: boolean;
}

type BranchOf<K extends string, N extends Node> = BranchBase & {
	readonly kind: K;
	readonly node: N;
};

type BranchKind = PlanBranch["kind"];
