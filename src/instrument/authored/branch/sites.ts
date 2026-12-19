import type { AstExpr, AstStatBlock, AstStatIf } from "@isentinel/luau-ast/ast";

import type { EmittedSites } from "../emitted-sites.ts";
import { linkEmittedSites } from "../emitted-sites.ts";
import type { ArmSite, BranchProbes } from "./arm-probes.ts";
import { emitBranch, emptyProbes } from "./arm-probes.ts";
import type { Candidate, GuardedIf } from "./candidates.ts";
import { candidateStreams, guardedIf } from "./candidates.ts";
import { linkChain } from "./link/chain.ts";
import type { BranchIssue, LinkContext } from "./link/context.ts";
import { firstEntry, report, take, takeIf } from "./link/context.ts";
import { linkSwitch } from "./link/switch.ts";
import { precedingInit, storesOnlyWhenAssigned, ternaryElse, ungrouped } from "./luau-shapes.ts";
import type { BranchOfKind, BranchRequest, RequestOf } from "./plan-types.ts";

const MEMBER_REREAD = "the emitted Luau reads the target again and stores on both paths";

export function linkAuthoredSites(input: {
	luau: AstStatBlock;
	luauSource: string;
	source: string;
	sourceMap: string;
}): { branches: BranchProbes; issues: Array<BranchIssue>; sites: EmittedSites } {
	const sites = linkEmittedSites(input);
	const { placed, plan } = sites;
	const context: LinkContext = {
		chains: new Map(),
		cursors: new Map(),
		entries: [],
		flags: 0,
		ifSites: new Map(),
		issues: [],
		out: emptyProbes(),
		source: input.source,
		streams: candidateStreams(placed),
		targets: new Map(placed.map((entry) => [entry.statement, entry.target])),
	};
	for (const request of plan.requests) {
		linkRequest(request, context);
	}

	context.out.branches.sort((left, right) => left.index - right.index);
	return { branches: context.out, issues: context.issues, sites };
}

function follows(previous: AstStatIf | undefined, statement: AstStatIf): boolean {
	if (previous === undefined || previous.elsebody === statement) {
		return true;
	}

	return previous.elsebody?.type === "AstStatBlock" && previous.elsebody.body.includes(statement);
}

function finishIf(
	context: LinkContext,
	{
		branch,
		last,
		sites,
	}: { branch: BranchOfKind<"if">; last: AstStatIf; sites: ReadonlyArray<AstStatIf> },
): void {
	const { elsebody } = last;
	const isWritten = branch.arms.some((arm) => arm.role === "else");
	if (elsebody?.type === "AstStatIf" || (elsebody !== undefined && !isWritten)) {
		report(context, {
			construct: branch.construct,
			reason: "the emitted Luau if has an else the TypeScript does not write",
			start: branch.start,
		});
		return;
	}

	const final: ArmSite =
		elsebody === undefined
			? { kind: "else", statement: last }
			: { block: elsebody, kind: "block" };
	const entries = sites.map((site): ArmSite => ({ block: site.thenbody, kind: "block" }));
	emitBranch(context.out, { branch, sites: [...entries, final] });
}

function linkIf({ branch, node, owner, step }: RequestOf<"if">, context: LinkContext): void {
	const sites = context.ifSites.getOrInsert(branch, []);
	if (step !== sites.length) {
		return;
	}

	const statement = takeIf(context, owner);
	if (statement === undefined || !follows(sites.at(-1), statement)) {
		const reason =
			statement === undefined
				? "no emitted Luau if selects its block"
				: "the emitted Luau if does not follow the previous one of its chain";
		report(context, { construct: branch.construct, reason, start: node.start });
		return;
	}

	sites.push(statement);
	if (sites.length === branch.arms.filter((arm) => arm.role === "then").length) {
		finishIf(context, { branch, last: statement, sites });
	}
}

function armEntry(expression: AstExpr): AstExpr {
	const inner = ungrouped(expression);
	return inner.type === "AstExprIfElse" ? inner.condition : expression;
}

function conditionalSites(
	candidate: Candidate,
): undefined | { entry: AstExpr; sites: Array<ArmSite> } {
	if (candidate.kind === "expr-if") {
		const { condition, falseExpr, trueExpr } = candidate.expr;
		return {
			entry: condition,
			sites: [
				{ expr: armEntry(trueExpr), kind: "wrap" },
				{ expr: armEntry(falseExpr), kind: "wrap" },
			],
		};
	}

	if (candidate.kind !== "stat-if") {
		return undefined;
	}

	const elsebody = ternaryElse(candidate.statement);
	return elsebody === undefined
		? undefined
		: {
				entry: candidate.statement.condition,
				sites: [
					{ block: candidate.statement.thenbody, kind: "block" },
					{ block: elsebody, kind: "block" },
				],
			};
}

function linkConditional({ branch, owner }: RequestOf<"cond-expr">, context: LinkContext): void {
	const found = take(context, { owner, pick: conditionalSites });
	if (found === undefined) {
		report(context, {
			construct: branch.construct,
			reason: "no emitted Luau decision selects its expressions",
			start: branch.start,
		});
		return;
	}

	const entry = firstEntry(context, { fallback: found.entry, operand: branch.node.test });
	context.entries.push({ entry, node: branch.node });
	emitBranch(context.out, { branch, sites: found.sites });
}

function guardSites(found: GuardedIf): Array<ArmSite> {
	return [
		{ kind: "else", statement: found.statement },
		{ block: found.statement.thenbody, kind: "block" },
	];
}

function linkOptional({ branch, owner }: RequestOf<"optional">, context: LinkContext): void {
	const found = take(context, {
		owner,
		pick: (candidate) => guardedIf(candidate, { test: "present" }),
	});
	if (found === undefined) {
		report(context, {
			construct: branch.construct,
			reason: "no emitted Luau nil check makes this access",
			start: branch.start,
		});
		return;
	}

	const { node } = branch;
	const operand = node.type === "MemberExpression" ? node.object : node.callee;
	const fallback = precedingInit(found.placed, found.guard.subject);
	context.entries.push({ entry: firstEntry(context, { fallback, operand }), node });
	emitBranch(context.out, { branch, sites: guardSites(found) });
}

function linkAssignment(
	{ branch, owner }: RequestOf<"logical-assignment">,
	context: LinkContext,
): void {
	const { node } = branch;
	const isNullish = node.operator === "??=";
	const wanted = (
		isNullish ? { test: "nil" } : { isNegated: node.operator === "||=", test: "truthy" }
	) satisfies Parameters<typeof guardedIf>[1];
	const found = take(context, { owner, pick: (candidate) => guardedIf(candidate, wanted) });
	const start = context.source.indexOf(node.operator, node.left.end);
	if (found === undefined) {
		report(context, {
			construct: branch.construct,
			reason: "no emitted Luau check selects the assignment",
			start,
		});
	} else if (
		!isNullish &&
		node.left.type === "MemberExpression" &&
		!storesOnlyWhenAssigned(found, found.guard.subject)
	) {
		report(context, { construct: branch.construct, reason: MEMBER_REREAD, start });
	} else {
		emitBranch(context.out, { branch, sites: guardSites(found) });
	}
}

function linkDefault({ branch, owner }: RequestOf<"default-arg">, context: LinkContext): void {
	const found = take(context, {
		owner,
		pick: (candidate) => guardedIf(candidate, { test: "nil" }),
	});
	if (found === undefined) {
		report(context, {
			construct: branch.construct,
			reason: "no emitted Luau nil check selects the default",
			start: branch.start,
		});
		return;
	}

	emitBranch(context.out, { branch, sites: guardSites(found) });
}

function linkGuarded(
	request: RequestOf<"default-arg" | "logical-assignment" | "optional">,
	context: LinkContext,
): void {
	const { branch } = request;
	switch (branch.kind) {
		case "default-arg": {
			linkDefault({ ...request, branch }, context);
			break;
		}
		case "logical-assignment": {
			linkAssignment({ ...request, branch }, context);
			break;
		}
		case "optional": {
			linkOptional({ ...request, branch }, context);
			break;
		}
	}
}

function linkKind(request: BranchRequest, context: LinkContext): void {
	const { branch } = request;
	switch (branch.kind) {
		case "binary-expr":
		case "nullish": {
			linkChain({ ...request, branch }, context);
			break;
		}
		case "cond-expr": {
			linkConditional({ ...request, branch }, context);
			break;
		}
		case "default-arg":
		case "logical-assignment":
		case "optional": {
			linkGuarded({ ...request, branch }, context);
			break;
		}
		case "if": {
			linkIf({ ...request, branch }, context);
			break;
		}
		case "switch": {
			linkSwitch({ ...request, branch }, context);
			break;
		}
	}
}

function linkRequest(request: BranchRequest, context: LinkContext): void {
	const reported = context.issues.length;
	linkKind(request, context);
	if (request.branch.id === undefined) {
		context.issues.length = reported;
	}
}
