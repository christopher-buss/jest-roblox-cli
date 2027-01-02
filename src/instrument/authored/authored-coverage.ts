import type { AstStatBlock, LuauSpan } from "@isentinel/luau-ast/ast";

import type { AuthoredItems, AuthoredLocation } from "../../coverage-data/coverage-map.ts";
import { toUtf16Columns } from "../collect/utf-16-columns.ts";
import type { CollectorResult } from "../coverage/accumulator.ts";
import type { AuthoredCoverageIssue } from "./authored-coverage-error.ts";
import type { BranchProbes } from "./branch/arm-probes.ts";
import { linkAuthoredSites } from "./branch/sites.ts";
import type { EmittedSites } from "./emitted/emitted-sites.ts";
import type { AuthoredPlan } from "./plan/plan-node.ts";

interface AuthoredCoverage {
	authored: AuthoredItems;
	issues: Array<AuthoredCoverageIssue>;
	result: CollectorResult;
}

export function planAuthoredCoverage({
	luau,
	luauSource,
	source,
	sourceMap,
	sourcePath,
}: {
	luau: AstStatBlock;
	luauSource: string;
	source: string;
	sourceMap: string;
	sourcePath: string;
}): AuthoredCoverage {
	const linked = linkAuthoredSites({ luau, luauSource, source, sourceMap });
	const { branches, sites } = linked;
	const { plan } = sites;
	const issues = [
		...sites.issues.map(({ node, reason }) => {
			return { construct: node.construct, reason, start: node.start };
		}),
		...linked.issues,
	].sort((left, right) => left.start - right.start);

	return {
		authored: describeItems(plan, branches),
		issues: issues.map(({ construct, reason, start }) => {
			const { column, line } = plan.positionOf(start);
			return { column: column + 1, construct, line, path: sourcePath, reason };
		}),
		result: toUtf16Columns(probesOf(sites, branches), luauSource),
	};
}

function nameOf(id: number, plan: AuthoredPlan): string {
	return plan.functions[id - 1]?.name ?? "(anonymous)";
}

function probesOf(
	{ functions, plan, statements }: EmittedSites,
	branches: BranchProbes,
): CollectorResult<LuauSpan> {
	return {
		branches: branches.branches,
		caseWraps: branches.caseWraps,
		functions: functions.map((site) => {
			return {
				name: nameOf(site.id, plan),
				bodyFirstColumn: site.bodyFirst.column,
				bodyFirstLine: site.bodyFirst.line,
				index: site.id,
				location: site.location,
			};
		}),
		implicitElseProbes: branches.implicitElseProbes,
		markProbes: branches.markProbes,
		statements: statements.flatMap((site) => {
			return site.condition === undefined
				? [{ index: site.id, location: site.location }]
				: [];
		}),
		statementWraps: statements.flatMap((site) => {
			return site.condition === undefined
				? []
				: [{ exprLocation: site.condition, index: site.id }];
		}),
		wrapProbes: branches.wrapProbes,
	};
}

function locationOf(node: { end: number; start: number }, plan: AuthoredPlan): AuthoredLocation {
	return { end: plan.positionOf(node.end), start: plan.positionOf(node.start) };
}

function describeBranches(plan: AuthoredPlan, linked: BranchProbes): AuthoredItems["branches"] {
	const emitted = new Set(linked.branches.map((branch) => branch.index));
	const branches: AuthoredItems["branches"] = {};
	for (const branch of plan.branches) {
		if (branch.id !== undefined && emitted.has(branch.id)) {
			branches[String(branch.id)] = {
				construct: branch.construct,
				location: locationOf(branch, plan),
				locations: branch.arms
					.filter((arm) => !arm.ignored)
					.map((arm) => locationOf(arm, plan)),
				type: branch.kind,
			};
		}
	}

	return branches;
}

function describeItems(plan: AuthoredPlan, linked: BranchProbes): AuthoredItems {
	const statements: AuthoredItems["statements"] = {};
	for (const node of plan.statements) {
		statements[String(node.id)] = {
			construct: node.construct,
			location: locationOf(node, plan),
		};
	}

	const functions: AuthoredItems["functions"] = {};
	for (const node of plan.functions) {
		functions[String(node.id)] = {
			name: node.name ?? "(anonymous)",
			location: locationOf(node, plan),
		};
	}

	return { branches: describeBranches(plan, linked), functions, statements };
}
