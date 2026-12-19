import type { ArmSite } from "../arm-probes.ts";
import { emitBranch } from "../arm-probes.ts";
import type { Candidate, GuardedIf } from "../candidates.ts";
import { guardedIf } from "../candidates.ts";
import type { GuardTest } from "../luau-shapes.ts";
import { lastAssignment, precedingInit } from "../luau-shapes.ts";
import type { RequestOf } from "../plan-types.ts";
import type { ChainState, LinkContext } from "./context.ts";
import { firstEntry, report, take } from "./context.ts";

type ChainRequest = RequestOf<"binary-expr" | "nullish">;

type DirectChain = Extract<Candidate, { kind: "chain" }>;

interface ChainLink {
	readonly context: LinkContext;
	readonly request: ChainRequest;
	readonly state: ChainState;
}

const NO_DECISION = "no emitted Luau decision evaluates this operand";

export function linkChain(request: ChainRequest, context: LinkContext): void {
	const state = stateOf(context, request);
	if (state.failed || state.isDirect) {
		return;
	}

	const link = { context, request, state };
	if (request.step === 1 && request.branch.node.operator !== "??") {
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
	} else if (request.step === 1) {
		startLowered(link, found);
	} else {
		continueLowered(link, found);
	}
}

function stateOf(context: LinkContext, request: ChainRequest): ChainState {
	return context.chains.getOrInsert(request.branch, {
		failed: false,
		guard: undefined,
		isDirect: false,
		sites: [],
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

function continueLowered(link: ChainLink, found: GuardedIf): void {
	const { request, state } = link;
	const { arms, node } = request.branch;
	const isNullish = node.operator === "??";
	const { statement } = found;
	state.sites.push(
		isNullish ? { kind: "else", statement } : { block: statement.thenbody, kind: "block" },
	);
	if (state.sites.length >= arms.length - (isNullish ? 1 : 0)) {
		finish(link, found);
	}
}

function startLowered(link: ChainLink, found: GuardedIf): void {
	const { context, request, state } = link;
	const { node } = request.branch;
	state.guard = found.guard;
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

function firstPick(
	branch: ChainRequest["branch"],
): (candidate: Candidate) => DirectChain | GuardedIf | undefined {
	const isOr = branch.node.operator === "||";
	return (candidate) => {
		if (candidate.kind !== "chain") {
			return guardedIf(candidate, { isNegated: isOr, test: "truthy" });
		}

		const isMatch =
			candidate.op === (isOr ? "Or" : "And") &&
			candidate.operands.length === branch.arms.length;
		return isMatch ? candidate : undefined;
	};
}

function linkFirstLogical(link: ChainLink): void {
	const { context, request, state } = link;
	const { branch, owner } = request;
	const direct = take(context, { owner, pick: firstPick(branch) });
	if (direct?.kind !== "chain") {
		if (direct === undefined) {
			fail(link, NO_DECISION);
		} else {
			startLowered(link, direct);
		}

		return;
	}

	state.isDirect = true;
	context.entries.push({ entry: direct.operands[0], node: branch.node });
	emitBranch(context.out, {
		branch,
		sites: direct.operands.map((expr): ArmSite => ({ expr, kind: "wrap" })),
	});
}

function wantedGuard({ request, state }: ChainLink): Parameters<typeof guardedIf>[1] {
	const { operator } = request.branch.node;
	const subject: Partial<Pick<GuardTest, "subject">> =
		state.guard === undefined ? {} : { subject: state.guard.subject };
	return operator === "??"
		? { ...subject, test: "nil" }
		: { ...subject, isNegated: operator === "||", test: "truthy" };
}
