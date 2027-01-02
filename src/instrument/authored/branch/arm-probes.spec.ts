import type { AstStatIf } from "@isentinel/luau-ast/ast";
import { fromPartial } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { ifIn, parseLuau } from "#test/helpers/unit/luau-parse.ts";
import type { ArmSite } from "./arm-probes.ts";
import { blockEnd, emitBranch, emptyProbes } from "./arm-probes.ts";
import type { PlanArm, PlanBranch } from "./plan-types.ts";

const LUAU = "if a == 1 then\n\tx()\nelse\n\ty()\nend\nz = w\n";

function statementOf(): AstStatIf {
	return ifIn(parseLuau(LUAU), 0);
}

function branchOf(id: number | undefined, ignored: Array<boolean>): PlanBranch {
	return fromPartial<PlanBranch>({
		id,
		arms: ignored.map((isIgnored) => fromPartial<PlanArm>({ ignored: isIgnored })),
		kind: "switch",
	});
}

describe(emitBranch, () => {
	it("should probe each arm at its site and number the counted arms from one", ({ expect }) => {
		expect.assertions(4);

		const statement = statementOf();
		const [assignment] = parseLuau(LUAU).body.slice(1);
		const sites: Array<ArmSite> = [
			{ block: statement.thenbody, kind: "block" },
			{ kind: "else", statement },
			{ expr: statement.condition, kind: "case" },
			{ expr: statement.condition, kind: "wrap" },
			{ kind: "after", statement: assignment! },
			{ flag: 2, kind: "default", position: { column: 1, line: 6 } },
		];
		const out = emptyProbes();

		emitBranch(out, { branch: branchOf(3, [false, false, true, false, false, false]), sites });

		expect(out.branches).toStrictEqual([
			{
				arms: [
					{ bodyFirstColumn: 2, bodyFirstLine: 2, location: statement.thenbody.location },
					{ bodyFirstColumn: 0, bodyFirstLine: 0, location: statement.location },
					{
						bodyFirstColumn: 0,
						bodyFirstLine: 0,
						location: statement.condition.location,
					},
					{ bodyFirstColumn: 0, bodyFirstLine: 0, location: assignment!.location },
					{
						bodyFirstColumn: 0,
						bodyFirstLine: 0,
						location: { beginColumn: 1, beginLine: 6, endColumn: 1, endLine: 6 },
					},
				],
				branchType: "switch",
				index: 3,
			},
		]);
		expect(out.implicitElseProbes).toStrictEqual([
			{ armIndex: 2, branchIndex: 3, ...endOf(statement) },
		]);
		expect([out.caseWraps, out.wrapProbes.map(({ armIndex }) => armIndex)]).toStrictEqual([
			[],
			[3],
		]);
		expect(out.markProbes).toStrictEqual([
			{ armIndex: 4, branchIndex: 3, column: 6, kind: "after", line: 6 },
			{ armIndex: 5, branchIndex: 3, column: 1, flag: 2, kind: "switch-default", line: 6 },
		]);
	});

	it("should wrap a case comparison so it counts where it holds", ({ expect }) => {
		expect.assertions(1);

		const statement = statementOf();
		const out = emptyProbes();

		emitBranch(out, {
			branch: branchOf(1, [false]),
			sites: [{ expr: statement.condition, kind: "case" }],
		});

		expect(out.caseWraps).toStrictEqual([
			{ armIndex: 1, branchIndex: 1, exprLocation: statement.condition.location },
		]);
	});

	it("should probe no decision that has no id", ({ expect }) => {
		expect.assertions(1);

		const out = emptyProbes();

		emitBranch(out, {
			branch: branchOf(undefined, [false]),
			sites: [{ kind: "else", statement: statementOf() }],
		});

		expect(out).toStrictEqual(emptyProbes());
	});
});

function endOf(statement: AstStatIf): { endColumn: number; endLine: number } {
	const { column, line } = blockEnd(statement.thenbody);
	return { endColumn: column, endLine: line };
}
