import type { AstStatRepeat } from "@isentinel/luau-ast/ast";
import type { Node } from "@oxc-project/types";

import { getBodyFirstStatement } from "../../../collect/collect-functions.ts";
import type { ArmSite } from "../arm-probes.ts";
import { blockEnd, emitBranch } from "../arm-probes.ts";
import type { PlacedStatement } from "../candidates.ts";
import type { Comparison, EmittedSwitch } from "../emitted-switch.ts";
import { readEmittedSwitch } from "../emitted-switch.ts";
import { soleItem, ungrouped } from "../luau-shapes.ts";
import type { BranchOfKind, RequestOf } from "../plan-types.ts";
import { unwrapped } from "../plan.ts";
import type { LinkContext } from "./context.ts";
import { report, take } from "./context.ts";

type SwitchBranch = BranchOfKind<"switch">;

interface SwitchLink {
	readonly branch: SwitchBranch;
	readonly emitted: EmittedSwitch;
	readonly repeat: AstStatRepeat;
}

export function linkSwitch({ branch, owner }: RequestOf<"switch">, context: LinkContext): void {
	const found = take(context, {
		owner,
		pick: (candidate) => (candidate.kind === "repeat" ? candidate : undefined),
	});
	const discriminant =
		found === undefined ? undefined : discriminantOf(context, { branch, placed: found.placed });
	if (found === undefined || discriminant === undefined) {
		report(context, {
			construct: branch.construct,
			reason: "no emitted Luau switch runs it",
			start: branch.start,
		});
		return;
	}

	const repeat = found.statement;
	const emitted = readEmittedSwitch(repeat, {
		discriminant,
		owns: (statement) => context.targets.get(statement) === owner,
	});
	const link = { branch, emitted, repeat };
	const cases = caseSites(context, link);
	const sites = cases === undefined ? undefined : withDefault(context, { link, sites: cases });
	if (sites !== undefined) {
		emitBranch(context.out, { branch, sites });
	}
}

function discriminantOf(
	context: LinkContext,
	{ branch, placed }: { branch: SwitchBranch; placed: PlacedStatement },
): string | undefined {
	const previous = placed.block?.body[placed.index - 1];
	const local =
		previous?.type === "AstStatLocal" && context.targets.get(previous) === placed.target
			? soleItem(previous.vars)
			: undefined;
	if (local !== undefined) {
		return local.name;
	}

	const discriminant = unwrapped(branch.node.discriminant);
	return discriminant.type === "Identifier" ? discriminant.name : undefined;
}

function isCompatibleLabel(label: Node, comparison: Comparison): boolean {
	const test = unwrapped(label);
	const right = ungrouped(comparison.right);
	return test.type !== "Literal" || ("value" in right && right.value === test.value);
}

function caseSites(
	context: LinkContext,
	{ branch, emitted }: SwitchLink,
): Array<ArmSite> | undefined {
	const sites: Array<ArmSite> = [];
	let isMissing = false;
	for (const clause of branch.node.cases) {
		if (clause.test === null) {
			continue;
		}

		const comparison = isMissing ? undefined : emitted.comparisons[sites.length];
		if (comparison === undefined || !isCompatibleLabel(clause.test, comparison.expr)) {
			isMissing = true;
			report(context, {
				construct: "SwitchCase",
				reason: "no emitted Luau comparison selects this case",
				start: clause.test.start,
			});
			continue;
		}

		sites.push({ expr: comparison.expr, kind: "case" });
	}

	return isMissing ? undefined : sites;
}

function flaggedDefault(context: LinkContext, { emitted, repeat }: SwitchLink): ArmSite {
	context.flags++;
	const flag = context.flags;
	const { markProbes } = context.out;
	markProbes.push({ ...getBodyFirstStatement(repeat.body), flag, kind: "switch-flag" });
	const caseIfs = new Set(emitted.comparisons.map((comparison) => comparison.caseIf));
	for (const { thenbody } of caseIfs) {
		markProbes.push({ ...getBodyFirstStatement(thenbody), flag, kind: "switch-match" });
	}

	const after = repeat.body.body[emitted.lastCaseIndex + 1];
	const position =
		after === undefined
			? blockEnd(repeat.body)
			: { column: after.location.beginColumn, line: after.location.beginLine };
	return { flag, kind: "default", position };
}

function defaultSite(
	context: LinkContext,
	{ defaultIndex, link }: { defaultIndex: number; link: SwitchLink },
): ArmSite | undefined {
	const { branch, emitted, repeat } = link;
	if (emitted.isIndexed) {
		return emitted.defaultGuard === undefined
			? undefined
			: { block: emitted.defaultGuard.thenbody, kind: "block" };
	}

	if (defaultIndex !== branch.arms.length - 1) {
		return undefined;
	}

	const isUncounted =
		branch.id === undefined || branch.arms.some((arm) => arm.role === "default" && arm.ignored);
	return isUncounted
		? { flag: 0, kind: "default", position: blockEnd(repeat.body) }
		: flaggedDefault(context, link);
}

function withDefault(
	context: LinkContext,
	{ link, sites }: { link: SwitchLink; sites: Array<ArmSite> },
): Array<ArmSite> | undefined {
	const { cases } = link.branch.node;
	const defaultIndex = cases.findIndex((clause) => clause.test === null);
	const clause = cases[defaultIndex];
	if (clause === undefined) {
		return sites;
	}

	const site = defaultSite(context, { defaultIndex, link });
	if (site === undefined) {
		report(context, {
			construct: "SwitchCase",
			reason: "no emitted Luau site selects a default written before a later case",
			start: clause.start,
		});
		return undefined;
	}

	return sites.toSpliced(defaultIndex, 0, site);
}
