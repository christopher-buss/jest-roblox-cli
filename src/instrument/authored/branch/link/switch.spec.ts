import type { AstStat } from "@isentinel/luau-ast/ast";
import { fromPartial } from "@total-typescript/shoehorn";

import { parseSync } from "oxc-parser";
import { describe, it } from "vitest";

import { linkContextOf, placedIn, statIfs } from "#test/helpers/unit/link-context.ts";
import { parseLuau } from "#test/helpers/unit/luau-parse.ts";
import type { PlanNode } from "../../plan/plan-node.ts";
import type { Candidate } from "../candidates.ts";
import type { BranchOfKind, RequestOf } from "../plan-types.ts";
import type { LinkContext } from "./context.ts";
import { linkSwitch } from "./switch.ts";

const OWNER = fromPartial<PlanNode>({ kind: "statement" });
const OTHER = fromPartial<PlanNode>({ kind: "statement" });
const LUAU = [
	"if q then end",
	"local _exp = f()",
	"repeat",
	"\tif _exp == 1 then",
	"\t\tbreak",
	"\tend",
	"until true",
	"",
].join("\n");

function switchRequest(
	source: string,
	{ ignored = [], ...fields }: { id?: number | undefined; ignored?: Array<number> } = {},
): RequestOf<"switch"> {
	const [node] = parseSync("source.ts", source).program.body;
	if (node?.type !== "SwitchStatement") {
		throw new Error("no switch");
	}

	const branch = fromPartial<BranchOfKind<"switch">>({
		id: 1,
		arms: node.cases.map((clause, index) => {
			return {
				ignored: ignored.includes(index),
				role: clause.test === null ? "default" : "case",
			};
		}),
		construct: "SwitchStatement",
		kind: "switch",
		node,
		start: node.start,
		...fields,
	});
	return fromPartial<RequestOf<"switch">>({ branch, node, owner: OWNER, step: 0 });
}

function contextOf({ caseOwner = OWNER, isLocalOwned = false } = {}): LinkContext {
	const block = parseLuau(LUAU);
	const placed = placedIn(block, OWNER);
	const [, local, repeat] = block.body;
	if (local === undefined || placed[2] === undefined || repeat?.type !== "AstStatRepeat") {
		throw new Error("no switch lowering");
	}

	const targets = new Map<AstStat, PlanNode>([
		[local, isLocalOwned ? OWNER : OTHER],
		[repeat, OWNER],
		...repeat.body.body.map((inner): [AstStat, PlanNode] => [inner, caseOwner]),
	]);
	const candidates = [
		...statIfs(placed, []),
		{ kind: "repeat", placed: placed[2], statement: repeat },
	] satisfies Array<Candidate>;
	return linkContextOf({ streams: new Map([[OWNER, candidates]]), targets });
}

describe(linkSwitch, () => {
	it("should count each case where it is compared and a last default where none matched", ({
		expect,
	}) => {
		expect.assertions(4);

		const context = contextOf({ isLocalOwned: true });

		linkSwitch(switchRequest("switch (f()) { case 1: break; default: }"), context);

		expect(context.issues).toStrictEqual([]);
		expect(context.out.caseWraps).toStrictEqual([
			{
				armIndex: 1,
				branchIndex: 1,
				exprLocation: { beginColumn: 5, beginLine: 4, endColumn: 14, endLine: 4 },
			},
		]);
		expect(
			context.out.markProbes.map(({ kind, line }) => `${kind}@${String(line)}`),
		).toStrictEqual(["switch-flag@4", "switch-match@5", "switch-default@7"]);
		expect(context.out.markProbes).toMatchObject([{ flag: 1 }, { flag: 1 }, { flag: 1 }]);
	});

	it.for([
		["an ignored default", { id: 1, ignored: [1] }, 0],
		["an uncounted switch", { id: undefined, ignored: [] }, 0],
		["an ignored case", { id: 1, ignored: [0] }, 3],
	] as const)(
		"should flag the default only where it is counted, given %s",
		([, { id, ignored }, flagged], { expect }) => {
			expect.assertions(1);

			const context = contextOf({ isLocalOwned: true });

			linkSwitch(
				switchRequest("switch (f()) { case 1: break; default: }", {
					id,
					ignored: [...ignored],
				}),
				context,
			);

			expect(context.out.markProbes).toHaveLength(flagged);
		},
	);

	it("should compare only in the ifs the switch statement owns", ({ expect }) => {
		expect.assertions(1);

		const context = contextOf({ caseOwner: OTHER, isLocalOwned: true });

		linkSwitch(switchRequest("switch (f()) { case 1: break; }"), context);

		expect(context.issues.map(({ reason }) => reason)).toStrictEqual([
			"no emitted Luau comparison selects this case",
		]);
	});

	it("should report a switch whose discriminant the Luau holds in no local it owns", ({
		expect,
	}) => {
		expect.assertions(1);

		const context = contextOf();

		linkSwitch(switchRequest("switch (f()) { case 1: break; }"), context);

		expect(context.issues.map(({ reason }) => reason)).toStrictEqual([
			"no emitted Luau switch runs it",
		]);
	});

	it("should report each case from the first label no comparison matches", ({ expect }) => {
		expect.assertions(1);

		const context = contextOf({ isLocalOwned: true });

		linkSwitch(switchRequest("switch (f()) { case 2: break; case 1: break; }"), context);

		expect(context.issues.map(({ start }) => start)).toStrictEqual([20, 35]);
	});
});
