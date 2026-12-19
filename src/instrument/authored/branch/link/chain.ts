import type { AstExpr } from "@isentinel/luau-ast/ast";

import type { ArmSite } from "../arm-probes.ts";
import { emitBranch } from "../arm-probes.ts";
import type { Candidate, GuardedIf } from "../candidates.ts";
import { guardedIf } from "../candidates.ts";
import {
	chainOperands,
	initialValue,
	lastAssignment,
	lastValueOf,
	precedingInit,
} from "../luau-shapes.ts";
import type { RequestOf } from "../plan-types.ts";
import type { ChainState, LinkContext } from "./context.ts";
import { claim, firstEntry, report, take } from "./context.ts";

type ChainRequest = RequestOf<"binary-expr" | "nullish">;

type DirectChain = Extract<Candidate, { kind: "chain" }>;

interface GuardPrefix {
	readonly chain: DirectChain;
	readonly kind: "prefix";
	readonly subject: string;
}

interface ChainLink {
	readonly context: LinkContext;
	readonly request: ChainRequest;
	readonly state: ChainState;
}

const NO_DECISION = "no emitted Luau decision evaluates this operand";

export function linkChain(request: ChainRequest, context: LinkContext): void {
	const state = stateOf(context, request);
	if (state.failed || state.isDirect || request.step < state.sites.length) {
		return;
	}

	const link = { context, request, state };
	if (request.step === 1) {
		linkFirstLogical(link);
		return;
	}

	const wanted = wantedGuard(link);
	const found = take(context, {
		owner: request.owner,
		pick: (candidate) => guardedIf(candidate, wanted),
	});
	if (found === undefined) {
		fail(link, NO_DECISION);
	} else {
		continueLowered(link, found);
	}
}

function stateOf(context: LinkContext, request: ChainRequest): ChainState {
	return context.chains.getOrInsert(request.branch, {
		failed: false,
		isDirect: false,
		sites: [],
		subject: undefined,
	});
}

function fail(link: ChainLink, reason: string): void {
	link.state.failed = true;
	const { branch, node } = link.request;
	report(link.context, { construct: branch.construct, reason, start: node.start });
}

function finish(link: ChainLink, found: GuardedIf): void {
	const { context, request, state } = link;
	const { branch } = request;
	if (branch.node.operator === "??") {
		const assignment = lastAssignment(found.statement.thenbody, found.guard.subject);
		if (assignment === undefined) {
			fail(link, "the emitted Luau does not assign the last operand where the chain ends");
			return;
		}

		state.sites.push({ kind: "after", statement: assignment });
	}

	emitBranch(context.out, { branch, sites: state.sites });
}

function chainOp(link: ChainLink): "And" | "Or" {
	return link.request.branch.node.operator === "&&" ? "And" : "Or";
}

function inlineRest(link: ChainLink, found: GuardedIf): ReadonlyArray<AstExpr> | undefined {
	const { context, request, state } = link;
	const op = chainOp(link);
	const value = lastValueOf(found.statement.thenbody, found.guard.subject);
	if (value?.type !== "AstExprBinary" || value.op !== op) {
		return undefined;
	}

	const operands = chainOperands(value, op);
	if (state.sites.length + operands.length > request.branch.arms.length) {
		return undefined;
	}

	claim(context, {
		owner: request.owner,
		pick: (candidate) => candidate.kind === "chain" && candidate.operands[0] === operands[0],
	});
	return operands;
}

function continueLowered(link: ChainLink, found: GuardedIf): void {
	const { request, state } = link;
	const { arms, node } = request.branch;
	const isNullish = node.operator === "??";
	const { statement } = found;
	if (isNullish) {
		state.sites.push({ kind: "else", statement });
	} else {
		const inline = inlineRest(link, found);
		state.sites.push(
			...(inline?.map((expr): ArmSite => ({ expr, kind: "wrap" })) ?? [
				{ block: statement.thenbody, kind: "block" },
			]),
		);
	}

	if (state.sites.length >= arms.length - (isNullish ? 1 : 0)) {
		finish(link, found);
	}
}

function wantedGuard({ request, state }: ChainLink): Parameters<typeof guardedIf>[1] {
	const { operator } = request.branch.node;
	const subject = state.subject === undefined ? {} : { subject: state.subject };
	return operator === "??"
		? { ...subject, test: "nil" }
		: { ...subject, isNegated: operator === "||", test: "truthy" };
}

function startLowered(link: ChainLink, found: GuardedIf): void {
	const { context, request, state } = link;
	const { node } = request.branch;
	state.subject = found.guard.subject;
	const entry = firstEntry(context, {
		fallback: precedingInit(found.placed, found.guard.subject),
		operand: node,
	});
	context.entries.push({ entry, node });
	if (node.operator !== "??") {
		if (entry === undefined) {
			fail(link, "no emitted Luau expression starts its first operand");
			return;
		}

		state.sites.push({ expr: entry, kind: "wrap" });
	}

	continueLowered(link, found);
}

function guardPrefix(chain: DirectChain): GuardPrefix | undefined {
	const initial = initialValue(chain.placed.statement);
	if (initial === undefined) {
		return undefined;
	}

	const [first] = chainOperands(initial.value, chain.op);
	return first === chain.operands[0]
		? { chain, kind: "prefix", subject: initial.subject }
		: undefined;
}

function firstPick(
	link: ChainLink,
): (candidate: Candidate) => DirectChain | GuardedIf | GuardPrefix | undefined {
	const { branch } = link.request;
	const op = chainOp(link);
	const guard = wantedGuard(link);
	return (candidate) => {
		if (candidate.kind !== "chain") {
			return guardedIf(candidate, guard);
		}

		if (candidate.op !== op) {
			return;
		}

		if (branch.node.operator !== "??" && candidate.operands.length < branch.arms.length) {
			return guardPrefix(candidate);
		}

		return candidate.operands.length === branch.arms.length ? candidate : undefined;
	};
}

function startPrefix(
	{ context, request, state }: ChainLink,
	{ chain, subject }: GuardPrefix,
): void {
	state.subject = subject;
	context.entries.push({ entry: chain.operands[0], node: request.branch.node });
	state.sites.push(...chain.operands.map((expr): ArmSite => ({ expr, kind: "wrap" })));
}

function linkFirstLogical(link: ChainLink): void {
	const { context, request, state } = link;
	const { branch, owner } = request;
	const direct = take(context, { owner, pick: firstPick(link) });
	if (direct?.kind !== "chain") {
		if (direct === undefined) {
			fail(link, NO_DECISION);
		} else if (direct.kind === "prefix") {
			startPrefix(link, direct);
		} else {
			startLowered(link, direct);
		}

		return;
	}

	state.isDirect = true;
	context.entries.push({ entry: direct.operands[0], node: branch.node });
	const last = direct.operands.length - 1;
	const isNullish = branch.node.operator === "??";
	emitBranch(context.out, {
		branch,
		sites: direct.operands.map((expr, index): ArmSite => {
			return { expr, kind: isNullish && index < last ? "case" : "wrap" };
		}),
	});
}
