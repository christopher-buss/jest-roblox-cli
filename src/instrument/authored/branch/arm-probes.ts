import type { AstExpr, AstStat, AstStatBlock, AstStatIf, LuauSpan } from "@isentinel/luau-ast/ast";

import { getBodyFirstStatement } from "../../collect/collect-functions.ts";
import type { CollectorResult, MarkProbe, SourcePosition } from "../../coverage/accumulator.ts";
import type { PlanBranch } from "./plan-types.ts";

export type BranchProbes = Pick<
	CollectorResult<LuauSpan>,
	"branches" | "caseWraps" | "implicitElseProbes" | "markProbes" | "wrapProbes"
>;

export type ArmSite =
	| { readonly block: AstStatBlock; readonly kind: "block" }
	| { readonly expr: AstExpr; readonly kind: "case" }
	| { readonly expr: AstExpr; readonly kind: "wrap" }
	| { readonly flag: number; readonly kind: "default"; readonly position: SourcePosition }
	| { readonly kind: "after"; readonly statement: AstStat }
	| { readonly kind: "else"; readonly statement: AstStatIf };

interface ArmAt {
	readonly armIndex: number;
	readonly branchIndex: number;
}

export function emptyProbes(): BranchProbes {
	return { branches: [], caseWraps: [], implicitElseProbes: [], markProbes: [], wrapProbes: [] };
}

export function blockEnd(block: AstStatBlock): SourcePosition {
	return { column: block.location.endColumn, line: block.location.endLine };
}

export function emitBranch(
	out: BranchProbes,
	{ branch, sites }: { branch: PlanBranch; sites: ReadonlyArray<ArmSite> },
): void {
	if (branch.id === undefined) {
		return;
	}

	const ignored = new Set(branch.arms.flatMap((arm, index) => (arm.ignored ? [index] : [])));
	const arms: BranchProbes["branches"][number]["arms"] = [];
	for (const [index, site] of sites.entries()) {
		if (ignored.has(index)) {
			continue;
		}

		const body =
			site.kind === "block" ? getBodyFirstStatement(site.block) : { column: 0, line: 0 };
		arms.push({
			bodyFirstColumn: body.column,
			bodyFirstLine: body.line,
			location: { ...siteLocation(site) },
		});
		emitArm(out, { at: { armIndex: arms.length, branchIndex: branch.id }, site });
	}

	out.branches.push({ arms, branchType: branch.kind, index: branch.id });
}

function siteLocation(site: ArmSite): LuauSpan {
	switch (site.kind) {
		case "after":
		case "else": {
			return site.statement.location;
		}
		case "block": {
			return site.block.location;
		}
		case "case":
		case "wrap": {
			return site.expr.location;
		}
		case "default": {
			const { column, line } = site.position;
			return { beginColumn: column, beginLine: line, endColumn: column, endLine: line };
		}
	}
}

function markOf(site: ArmSite, at: ArmAt): MarkProbe | undefined {
	if (site.kind === "after") {
		const { endColumn, endLine } = site.statement.location;
		return { ...at, column: endColumn, kind: "after", line: endLine };
	}

	return site.kind === "default"
		? { ...at, flag: site.flag, kind: "switch-default", ...site.position }
		: undefined;
}

function emitArm(out: BranchProbes, { at, site }: { at: ArmAt; site: ArmSite }): void {
	if (site.kind === "case" || site.kind === "wrap") {
		const probes = site.kind === "case" ? out.caseWraps : out.wrapProbes;
		probes.push({ ...at, exprLocation: { ...site.expr.location } });
		return;
	}

	if (site.kind === "else") {
		const end = blockEnd(site.statement.thenbody);
		out.implicitElseProbes.push({ ...at, endColumn: end.column, endLine: end.line });
		return;
	}

	const mark = markOf(site, at);
	if (mark !== undefined) {
		out.markProbes.push(mark);
	}
}
