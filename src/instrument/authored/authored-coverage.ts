import type { AstStatBlock, LuauSpan } from "@isentinel/luau-ast/ast";

import type { AuthoredItems, AuthoredLocation } from "../../coverage-data/coverage-map.ts";
import type { CollectorResult } from "../coverage/accumulator.ts";
import { toUtf16Columns } from "../utf-16-columns.ts";
import type { AuthoredCoverageIssue } from "./authored-coverage-error.ts";
import type { EmittedSites } from "./emitted-sites.ts";
import { linkEmittedSites } from "./emitted-sites.ts";
import type { AuthoredPlan, PlanNode } from "./plan-node.ts";

interface AuthoredCoverage {
	authored: AuthoredItems;
	issues: Array<AuthoredCoverageIssue>;
	result: CollectorResult;
}

export function planAuthoredCoverage({
	luau,
	luauCoverage,
	luauSource,
	source,
	sourceMap,
	sourcePath,
}: {
	luau: AstStatBlock;
	luauCoverage: CollectorResult;
	luauSource: string;
	source: string;
	sourceMap: string;
	sourcePath: string;
}): AuthoredCoverage {
	const sites = linkEmittedSites({ luau, luauSource, source, sourceMap });
	const { plan } = sites;
	const probes = toUtf16Columns(probesOf(sites), luauSource);

	return {
		authored: describeItems(plan),
		issues: sites.issues.map(({ node, reason }) => {
			const { column, line } = plan.positionOf(node.start);
			return {
				column: column + 1,
				construct: node.construct,
				line,
				path: sourcePath,
				reason,
			};
		}),
		result: {
			...luauCoverage,
			functions: probes.functions,
			statements: probes.statements,
			statementWraps: probes.statementWraps,
		},
	};
}

function nameOf(id: number, plan: AuthoredPlan): string {
	return plan.functions[id - 1]?.name ?? "(anonymous)";
}

function probesOf({ functions, plan, statements }: EmittedSites): CollectorResult<LuauSpan> {
	return {
		branches: [],
		functions: functions.map((site) => {
			return {
				name: nameOf(site.id, plan),
				bodyFirstColumn: site.bodyFirst.column,
				bodyFirstLine: site.bodyFirst.line,
				index: site.id,
				location: site.location,
			};
		}),
		implicitElseProbes: [],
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
		wrapProbes: [],
	};
}

function locationOf(node: PlanNode, plan: AuthoredPlan): AuthoredLocation {
	return { end: plan.positionOf(node.end), start: plan.positionOf(node.start) };
}

function describeItems(plan: AuthoredPlan): AuthoredItems {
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

	return { functions, statements };
}
