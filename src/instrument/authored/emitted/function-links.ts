import type { AstExprFunction, LuauSpan } from "@isentinel/luau-ast/ast";

import { getBodyFirstStatement } from "../../collect/collect-functions.ts";
import type { PlanNode } from "../plan/plan-node.ts";
import type { LuauFunction } from "./luau-statements.ts";
import { startOf } from "./luau-statements.ts";
import type { SourceLookup } from "./source-lookup.ts";

export type FunctionLinks = Map<AstExprFunction, PlanNode>;

export interface FunctionEncounter {
	readonly luau: LuauFunction;
	readonly scope: PlanNode;
}

export interface FunctionSite {
	readonly id: number;
	readonly bodyFirst: { column: number; line: number };
	readonly location: LuauSpan;
}

type HeadLookup = Pick<SourceLookup, "functionAt">;

export function headLink(lookup: HeadLookup, luauFunction: LuauFunction): PlanNode | undefined {
	return lookup.functionAt({
		from: luauFunction.start,
		until: startOf(luauFunction.func.body.location),
	});
}

export function linkFunctions(
	encounters: ReadonlyArray<FunctionEncounter>,
	lookup: HeadLookup,
): FunctionLinks {
	const links: FunctionLinks = new Map();
	for (const { luau } of encounters) {
		const linked = headLink(lookup, luau);
		if (linked !== undefined) {
			links.set(luau.func, linked);
		}
	}

	const linkedNodes = new Set(links.values());
	const byScope = new Map<PlanNode, Array<LuauFunction>>();
	for (const { luau, scope } of encounters) {
		if (!links.has(luau.func)) {
			byScope.set(scope, [...(byScope.get(scope) ?? []), luau]);
		}
	}

	for (const [scope, luauFunctions] of byScope) {
		const candidates = authoredFunctionsIn(scope).filter((node) => !linkedNodes.has(node));
		pairFunctions({ candidates, links, luauFunctions });
	}

	return links;
}

export function functionSites(
	encounters: ReadonlyArray<FunctionEncounter>,
	links: FunctionLinks,
): Array<FunctionSite> {
	return encounters.flatMap(({ luau }) => {
		const linked = links.get(luau.func);
		if (linked?.id === undefined) {
			return [];
		}

		const bodyFirst = getBodyFirstStatement(luau.func.body);
		return [{ id: linked.id, bodyFirst, location: luau.func.location }];
	});
}

function authoredFunctionsIn(scope: PlanNode): Array<PlanNode> {
	const found: Array<PlanNode> = [];
	const stack = [...scope.children];
	for (let node = stack.shift(); node !== undefined; node = stack.shift()) {
		if (node.kind === "function") {
			found.push(node);
		} else if (node.kind === "wrapper") {
			stack.unshift(...node.children);
		}
	}

	return found;
}

function pairFunctions({
	candidates,
	links,
	luauFunctions,
}: {
	candidates: ReadonlyArray<PlanNode>;
	links: FunctionLinks;
	luauFunctions: ReadonlyArray<LuauFunction>;
}): void {
	const remainingNodes = [...candidates];
	const remainingLuau: Array<LuauFunction> = [];
	for (const luau of luauFunctions) {
		const named = remainingNodes.filter((node) => {
			return node.name !== undefined && node.name === luau.name;
		});
		const [match] = named;
		if (match !== undefined && named.length === 1) {
			links.set(luau.func, match);
			remainingNodes.splice(remainingNodes.indexOf(match), 1);
		} else {
			remainingLuau.push(luau);
		}
	}

	if (remainingNodes.length !== remainingLuau.length) {
		return;
	}

	for (
		let luau = remainingLuau.shift(), node = remainingNodes.shift();
		node !== undefined && luau !== undefined;
		node = remainingNodes.shift(), luau = remainingLuau.shift()
	) {
		links.set(luau.func, node);
	}
}
