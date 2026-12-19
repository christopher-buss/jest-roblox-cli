import type { AstStat, AstStatBlock } from "@isentinel/luau-ast/ast";

import type { Candidate, PlacedStatement } from "#src/instrument/authored/branch/candidates.ts";
import type { LinkContext } from "#src/instrument/authored/branch/link/context.ts";
import type { GuardTest } from "#src/instrument/authored/branch/luau-shapes.ts";
import type { PlanNode } from "#src/instrument/authored/plan-node.ts";

export function placedIn(block: AstStatBlock, target: PlanNode): Array<PlacedStatement> {
	return block.body.map((statement, index) => {
		return { block, index, statement, target };
	});
}

export function statIfs(
	placed: ReadonlyArray<PlacedStatement>,
	guards: ReadonlyArray<GuardTest | undefined>,
): Array<Candidate> {
	return placed.flatMap((entry) => {
		const { statement } = entry;
		return statement.type === "AstStatIf"
			? [{ guard: guards[entry.index], kind: "stat-if", placed: entry, statement }]
			: [];
	});
}

export function linkContextOf({
	source = "",
	streams = new Map(),
	targets = new Map(),
}: {
	source?: string;
	streams?: ReadonlyMap<PlanNode, ReadonlyArray<Candidate>>;
	targets?: ReadonlyMap<AstStat, PlanNode>;
}): LinkContext {
	return {
		chains: new Map(),
		cursors: new Map(),
		entries: [],
		flags: 0,
		ifSites: new Map(),
		issues: [],
		out: {
			branches: [],
			caseWraps: [],
			implicitElseProbes: [],
			markProbes: [],
			wrapProbes: [],
		},
		source,
		streams,
		targets,
	};
}
