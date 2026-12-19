import type { AstExpr, AstStat, AstStatIf } from "@isentinel/luau-ast/ast";
import type { Node } from "@oxc-project/types";

import type { PlanNode } from "../../plan-node.ts";
import type { ArmSite, BranchProbes } from "../arm-probes.ts";
import type { Candidate } from "../candidates.ts";
import type { GuardTest } from "../luau-shapes.ts";
import type { PlanBranch } from "../plan-types.ts";

export interface BranchIssue {
	readonly construct: string;
	readonly reason: string;
	readonly start: number;
}

export interface ChainState {
	failed: boolean;
	guard: GuardTest | undefined;
	isDirect: boolean;
	readonly sites: Array<ArmSite>;
}

export interface LinkContext {
	readonly chains: Map<PlanBranch, ChainState>;
	readonly cursors: Map<PlanNode, number>;
	readonly entries: Array<{ entry: AstExpr | undefined; node: Node }>;
	flags: number;
	readonly ifSites: Map<PlanBranch, Array<AstStatIf>>;
	readonly issues: Array<BranchIssue>;
	readonly out: BranchProbes;
	readonly source: string;
	readonly streams: ReadonlyMap<PlanNode, ReadonlyArray<Candidate>>;
	readonly targets: ReadonlyMap<AstStat, PlanNode>;
}

export function take<T>(
	context: LinkContext,
	{ owner, pick }: { owner: PlanNode; pick: (candidate: Candidate) => T | undefined },
): T | undefined {
	const cursor = context.cursors.get(owner) ?? 0;
	for (const [index, candidate] of streamOf(context, owner).entries()) {
		const picked = index < cursor ? undefined : pick(candidate);
		if (picked !== undefined) {
			context.cursors.set(owner, index + 1);
			return picked;
		}
	}

	return undefined;
}

export function takeIf(context: LinkContext, owner: PlanNode): AstStatIf | undefined {
	const stream = streamOf(context, owner);
	const cursor = context.cursors.get(owner) ?? 0;
	const block = stream[cursor]?.placed.block;
	const index = stream.findLastIndex((candidate, at) => {
		return at >= cursor && candidate.kind === "stat-if" && candidate.placed.block === block;
	});
	const candidate = stream[index];
	if (candidate?.kind !== "stat-if") {
		return undefined;
	}

	context.cursors.set(owner, index + 1);
	return candidate.statement;
}

export function report(context: LinkContext, issue: BranchIssue): void {
	context.issues.push(issue);
}

export function firstEntry(
	context: LinkContext,
	{ fallback, operand }: { fallback: AstExpr | undefined; operand: Node },
): AstExpr | undefined {
	const within = context.entries.find(({ node }) => {
		return operand.start <= node.start && node.end <= operand.end;
	});
	return within?.entry ?? fallback;
}

function streamOf(context: LinkContext, owner: PlanNode): ReadonlyArray<Candidate> {
	return context.streams.get(owner) ?? [];
}
