import type { AstExpr, AstStatBlock } from "@isentinel/luau-ast/ast";
import type { Node } from "@oxc-project/types";
import { fromPartial } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { linkContextOf, placedIn, statIfs } from "#test/helpers/unit/link-context.ts";
import { ifIn, parseLuau } from "#test/helpers/unit/luau-parse.ts";
import type { PlanNode } from "../../plan/plan-node.ts";
import type { Candidate } from "../candidates.ts";
import type { LinkContext } from "./context.ts";
import { claim, firstEntry, report, take, takeIf } from "./context.ts";

const OWNER = fromPartial<PlanNode>({ kind: "statement" });

function streamOf(luau: string): Array<Candidate> {
	return statIfs(placedIn(parseLuau(luau), OWNER), []);
}

function lineOf(candidate: Candidate | undefined): number | undefined {
	return candidate?.placed.statement.location.beginLine;
}

function valuesOf(luau: string): Array<AstExpr> {
	return parseLuau(luau).body.flatMap((statement) => {
		return statement.type === "AstStatAssign" ? statement.values : [];
	});
}

function rangeOf(start: number, end: number): Node {
	return fromPartial<Node>({ end, start });
}

function nestedBlockOf(block: AstStatBlock): AstStatBlock {
	const nested = block.body.find((statement) => statement.type === "AstStatBlock");
	if (nested?.type !== "AstStatBlock") {
		throw new Error("no do block");
	}

	return nested;
}

function streamContext(stream: Array<Candidate>): LinkContext {
	return linkContextOf({ streams: new Map([[OWNER, stream]]) });
}

function identity(candidate: Candidate): Candidate {
	return candidate;
}

describe("context", () => {
	describe(take, () => {
		it("should pick from where the last pick of the owner stopped", ({ expect }) => {
			expect.assertions(3);

			const context = linkContextOf({
				streams: new Map([[OWNER, streamOf("if a then end\nif b then end\n")]]),
			});

			expect(lineOf(take(context, { owner: OWNER, pick: identity }))).toBe(1);
			expect(lineOf(take(context, { owner: OWNER, pick: identity }))).toBe(2);
			expect(take(context, { owner: OWNER, pick: identity })).toBeUndefined();
		});

		it("should pick nothing for an owner with no decisions", ({ expect }) => {
			expect.assertions(1);

			expect(
				take(linkContextOf({}), { owner: OWNER, pick: (candidate) => candidate }),
			).toBeUndefined();
		});
	});

	describe(claim, () => {
		it("should keep take from a claimed candidate and claim nothing without a match", ({
			expect,
		}) => {
			expect.assertions(2);

			const context = linkContextOf({
				streams: new Map([[OWNER, streamOf("if a then end\nif b then end\n")]]),
			});

			claim(context, { owner: OWNER, pick: (candidate) => lineOf(candidate) === 1 });
			claim(context, { owner: OWNER, pick: () => false });

			expect(context.claimed.size).toBe(1);
			expect(lineOf(take(context, { owner: OWNER, pick: identity }))).toBe(2);
		});
	});

	describe(takeIf, () => {
		it("should take the last if of the block the next decision sits in", ({ expect }) => {
			expect.assertions(3);

			const stream = streamOf("if a then end\nif b then end\ndo end\n");
			const context = linkContextOf({ streams: new Map([[OWNER, stream]]) });

			expect(takeIf(context, OWNER)!.location.beginLine).toBe(2);
			expect(takeIf(context, OWNER)).toBeUndefined();
			expect(takeIf(linkContextOf({}), OWNER)).toBeUndefined();
		});

		it("should take no if before the cursor, past another decision or in another block", ({
			expect,
		}) => {
			expect.assertions(3);

			const block = parseLuau("if a then end\ndo\n\tif b then end\nend\n");
			const [outer] = statIfs(placedIn(block, OWNER), []);
			const [inner] = statIfs(placedIn(nestedBlockOf(block), OWNER), []);
			const chain = fromPartial<Candidate>({ kind: "chain", placed: outer!.placed });
			const pastCursor = streamContext([outer!, chain]);
			pastCursor.cursors.set(OWNER, 1);

			expect(takeIf(pastCursor, OWNER)).toBeUndefined();
			expect(takeIf(streamContext([outer!, chain]), OWNER)).toBe(ifIn(block, 0));
			expect(takeIf(streamContext([outer!, inner!]), OWNER)).toBe(ifIn(block, 0));
		});

		it("should look past a claimed or taken candidate for the block of the next if", ({
			expect,
		}) => {
			expect.assertions(2);

			const block = parseLuau("do\n\tif b then end\nend\nif a then end\n");
			const [inner] = statIfs(placedIn(nestedBlockOf(block), OWNER), []);
			const [outer] = statIfs(placedIn(block, OWNER), []);
			const claimed = streamContext([inner!, outer!]);
			claimed.claimed.add(inner!);
			const taken = streamContext([inner!, outer!]);
			taken.cursors.set(OWNER, 1);

			expect(takeIf(claimed, OWNER)).toBe(ifIn(block, 1));
			expect(takeIf(taken, OWNER)).toBe(ifIn(block, 1));
		});
	});

	describe(firstEntry, () => {
		it("should give the entry recorded inside an operand, else the fallback", ({ expect }) => {
			expect.assertions(4);

			const [inner, other] = valuesOf("x = a\ny = b\n");
			const context = linkContextOf({});
			context.entries.push({ entry: inner, node: rangeOf(4, 6) });

			expect(firstEntry(context, { fallback: other, operand: rangeOf(2, 8) })).toBe(inner);
			expect(firstEntry(context, { fallback: other, operand: rangeOf(4, 6) })).toBe(inner);
			expect(firstEntry(context, { fallback: other, operand: rangeOf(3, 5) })).toBe(other);
			expect(firstEntry(context, { fallback: other, operand: rangeOf(7, 9) })).toBe(other);
		});
	});

	describe(report, () => {
		it("should keep each issue in order", ({ expect }) => {
			expect.assertions(1);

			const context = linkContextOf({});
			report(context, { construct: "IfStatement", reason: "first", start: 0 });
			report(context, { construct: "IfStatement", reason: "second", start: 1 });

			expect(context.issues.map(({ reason }) => reason)).toStrictEqual(["first", "second"]);
		});
	});
});
