import type { BranchPlan } from "../branch/plan-types.ts";

export interface PlanNode {
	readonly id: number | undefined;
	readonly name: string | undefined;
	readonly alternate: PlanNode | undefined;
	readonly bodyStart: number;
	readonly children: Array<PlanNode>;
	readonly construct: string;
	readonly end: number;
	readonly hasPrologue: boolean;
	readonly headStart: number;
	readonly ignored: boolean;
	readonly isStatic: boolean;
	readonly kind: PlanNodeKind;
	readonly parent: PlanNode | undefined;
	readonly start: number;
}

export interface AuthoredPlan extends BranchPlan, SourcePositions {
	readonly functions: ReadonlyArray<PlanNode>;
	readonly root: PlanNode;
	readonly statements: ReadonlyArray<PlanNode>;
}

type PlanNodeKind = "class" | "function" | "statement" | "wrapper";

interface PlanPosition {
	column: number;
	line: number;
}

interface SourcePositions {
	readonly offsetOf: (position: PlanPosition) => number | undefined;
	readonly positionOf: (offset: number) => PlanPosition;
}

export function sourcePositions(source: string): SourcePositions {
	const lineStarts = [0];
	for (let index = source.indexOf("\n"); index !== -1; index = source.indexOf("\n", index + 1)) {
		lineStarts.push(index + 1);
	}

	return {
		offsetOf: ({ column, line }) => {
			const lineStart = lineStarts[line - 1];
			return lineStart === undefined ? undefined : lineStart + column;
		},
		positionOf: (offset) => {
			const line = lineStarts.findLastIndex((start) => start <= offset) + 1;
			return { column: offset - source.lastIndexOf("\n", offset - 1) - 1, line };
		},
	};
}

export function innermostAt(root: PlanNode, offset: number): PlanNode {
	let current = root;
	for (;;) {
		const child = current.children.find((node) => node.start <= offset && offset < node.end);
		if (child === undefined) {
			return current;
		}

		current = child;
	}
}

export function isInHead(node: PlanNode, offset: number): boolean {
	return node.kind === "function" && node.headStart <= offset && offset < node.bodyStart;
}
