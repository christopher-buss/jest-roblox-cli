import type { AstStat, AstStatBlock, LuauSpan } from "@isentinel/luau-ast/ast";

import type { PlacedStatement } from "../branch/candidates.ts";
import type { AuthoredPlan, PlanNode } from "../plan/plan-node.ts";
import type { FunctionEncounter, FunctionLinks, FunctionSite } from "./function-links.ts";
import { functionSites, headLink, linkFunctions } from "./function-links.ts";
import type { LuauFunction } from "./luau-statements.ts";
import { functionsOf, nestedBlocks } from "./luau-statements.ts";
import type { SourceLookup } from "./source-lookup.ts";
import { createSourceLookup } from "./source-lookup.ts";
import type { PathState } from "./statement-target.ts";
import { statementTarget } from "./statement-target.ts";

export interface EmittedSites {
	readonly functions: ReadonlyArray<FunctionSite>;
	readonly issues: ReadonlyArray<SiteIssue>;
	readonly placed: ReadonlyArray<PlacedStatement>;
	readonly plan: AuthoredPlan;
	readonly statements: ReadonlyArray<StatementSite>;
}

interface StatementSite {
	readonly id: number;
	readonly condition?: LuauSpan;
	location: LuauSpan;
}

interface SiteIssue {
	readonly node: PlanNode;
	readonly reason: string;
}

interface LinkContext {
	readonly links: FunctionLinks;
	readonly lookup: SourceLookup;
}

interface SiteCollector {
	readonly ambiguous: Set<PlanNode>;
	readonly placed: Array<PlacedStatement>;
	readonly statements: Array<StatementSite>;
	readonly statementSites: Set<PlanNode>;
}

interface WalkOptions {
	readonly context: LinkContext;
	readonly isBodyTop?: boolean;
	readonly isElseIf?: boolean;
	readonly onFunction: ((encounter: FunctionEncounter) => void) | undefined;
	readonly onStatement: SiteCollector | undefined;
	readonly state: PathState;
}

interface Recorded {
	readonly site: StatementSite;
	readonly target: PlanNode;
}

type StatementOptions = WalkOptions & {
	following: ReadonlyArray<AstStat>;
	placement: Pick<PlacedStatement, "block" | "index">;
	previous: Recorded | undefined;
};

export function linkEmittedSites(input: {
	luau: AstStatBlock;
	luauSource: string;
	source: string;
	sourceMap: string;
}): EmittedSites {
	const lookup = createSourceLookup(input);
	const encounters = encounterFunctions(input.luau, { links: new Map(), lookup });
	const context = { links: linkFunctions(encounters, lookup), lookup } satisfies LinkContext;

	const collector = {
		ambiguous: new Set(),
		placed: [],
		statements: [],
		statementSites: new Set(),
	} satisfies SiteCollector;
	walkBlock(input.luau, {
		context,
		onFunction: undefined,
		onStatement: collector,
		state: freshState(lookup.plan.root),
	});

	return {
		functions: functionSites(encounters, context.links),
		issues: collectIssues(collector, context),
		placed: collector.placed,
		plan: lookup.plan,
		statements: collector.statements,
	};
}

function freshState(scope: PlanNode): PathState {
	return { active: new Set(), closed: new Set(), mayHaveRun: new Set(), scope };
}

function encounterFunctions(luau: AstStatBlock, context: LinkContext): Array<FunctionEncounter> {
	const encounters: Array<FunctionEncounter> = [];
	walkBlock(luau, {
		context,
		onFunction: (encounter) => {
			encounters.push(encounter);
		},
		onStatement: undefined,
		state: freshState(context.lookup.plan.root),
	});
	return encounters;
}

function collectIssues(collector: SiteCollector, context: LinkContext): Array<SiteIssue> {
	const { plan } = context.lookup;
	const linkedFunctions = new Set(context.links.values());
	const issues: Array<SiteIssue> = [];
	for (const node of plan.statements) {
		if (collector.ambiguous.has(node)) {
			const reason = "it can run again after an emitted copy that may have run";
			issues.push({ node, reason });
		} else if (!collector.statementSites.has(node)) {
			issues.push({ node, reason: "no emitted Luau statement starts it" });
		}
	}

	for (const node of plan.functions) {
		if (!linkedFunctions.has(node)) {
			issues.push({ node, reason: "no emitted Luau function runs it" });
		}
	}

	return issues.sort((left, right) => left.node.start - right.node.start);
}

function nestedState(state: PathState, scope: PlanNode): PathState {
	return {
		active: new Set(state.active),
		closed: new Set(state.closed),
		mayHaveRun: new Set(state.mayHaveRun),
		scope,
	};
}

function absorb(parent: PathState, child: PathState): void {
	for (const node of [...child.active, ...child.mayHaveRun]) {
		parent.mayHaveRun.add(node);
	}
}

function walkBlock(block: AstStatBlock, options: WalkOptions): void {
	let previous: Recorded | undefined;
	for (const [index, statement] of block.body.entries()) {
		previous = walkStatement(statement, {
			...options,
			following: block.body.slice(index + 1),
			placement: { block, index },
			previous,
		});
	}
}

function recordStatement(
	collector: SiteCollector,
	{
		isElseIf,
		previous,
		state,
		statement,
		target,
	}: {
		isElseIf: boolean;
		previous: Recorded | undefined;
		state: PathState;
		statement: AstStat;
		target: PlanNode;
	},
): Recorded | undefined {
	if (target.kind !== "statement" || target.id === undefined) {
		return undefined;
	}

	if (state.active.has(target)) {
		if (previous?.target !== target) {
			return undefined;
		}

		const { endColumn, endLine } = statement.location;
		previous.site.location = { ...previous.site.location, endColumn, endLine };
		return previous;
	}

	if (state.mayHaveRun.has(target)) {
		collector.ambiguous.add(target);
		return undefined;
	}

	const site = {
		id: target.id,
		location: { ...statement.location },
		...(isElseIf && statement.type === "AstStatIf"
			? { condition: { ...statement.condition.location } }
			: {}),
	} satisfies StatementSite;
	collector.statements.push(site);
	collector.statementSites.add(target);
	state.active.add(target);
	return { site, target };
}

function placeStatement(
	collector: SiteCollector,
	{
		options,
		statement,
		target,
	}: { options: StatementOptions; statement: AstStat; target: PlanNode },
): Recorded | undefined {
	collector.placed.push({ ...options.placement, statement, target });
	return recordStatement(collector, {
		isElseIf: options.isElseIf === true,
		previous: options.previous,
		state: options.state,
		statement,
		target,
	});
}

function walkStatement(statement: AstStat, options: StatementOptions): Recorded | undefined {
	const { context, onStatement, state } = options;
	const target = statementTarget(context.lookup, {
		following: options.following,
		isBodyTop: options.isBodyTop === true,
		state,
		statement,
	});
	const recorded =
		onStatement === undefined
			? undefined
			: placeStatement(onStatement, { options, statement, target });

	const inner = {
		...options,
		isBodyTop: false,
		isElseIf: false,
		state: { ...state, scope: target },
	};
	for (const luauFunction of functionsOf(statement)) {
		walkFunction(luauFunction, inner);
	}

	walkNestedBlocks(statement, inner);
	return recorded;
}

function walkNestedBlocks(statement: AstStat, options: WalkOptions): void {
	const { state } = options;
	if (statement.type === "AstStatBlock") {
		walkBlock(statement, options);
		return;
	}

	const arms: Array<PathState> = [];
	for (const block of nestedBlocks(statement)) {
		const child = nestedState(state, state.scope);
		walkBlock(block, { ...options, state: child });
		arms.push(child);
	}

	if (statement.type === "AstStatIf" && statement.elsebody?.type === "AstStatIf") {
		const child = nestedState(state, state.scope);
		walkStatement(statement.elsebody, {
			...options,
			following: [],
			isElseIf: true,
			placement: { block: undefined, index: 0 },
			previous: undefined,
			state: child,
		});
		arms.push(child);
	}

	for (const child of arms) {
		absorb(state, child);
	}
}

function walkFunction(luauFunction: LuauFunction, options: WalkOptions): void {
	const { context, onFunction, state } = options;
	const linked = context.links.get(luauFunction.func) ?? headLink(context.lookup, luauFunction);
	onFunction?.({ luau: luauFunction, scope: state.scope });

	if (linked !== undefined) {
		walkBlock(luauFunction.func.body, {
			...options,
			isBodyTop: true,
			state: freshState(linked),
		});
		return;
	}

	const child = nestedState(state, state.scope);
	walkBlock(luauFunction.func.body, { ...options, state: child });
	absorb(state, child);
}
