import type { AstStatRepeat } from "@isentinel/luau-ast/ast";

import { describe, it } from "vitest";

import { parseLuau } from "#test/helpers/unit/luau-parse.ts";
import { readEmittedSwitch } from "./emitted-switch.ts";

function repeatOf(luau: string): AstStatRepeat {
	const repeat = parseLuau(`local v, _i\n${luau}\n`).body[1];
	if (repeat?.type !== "AstStatRepeat") {
		throw new Error("no repeat");
	}

	return repeat;
}

function summary(luau: string, owns: (line: number) => boolean = () => true): Array<unknown> {
	const found = readEmittedSwitch(repeatOf(luau), {
		discriminant: "v",
		owns: (statement) => owns(statement.location.beginLine),
	});
	return [
		found.comparisons.map(({ caseIf, expr }) => {
			return `${String(caseIf.location.beginLine)}:${String(expr.location.beginColumn)}`;
		}),
		found.defaultGuard?.location.beginLine,
		found.isIndexed,
		found.lastCaseIndex,
	];
}

describe(readEmittedSwitch, () => {
	it("should read each comparison of the discriminant, in order, and the last case if", ({
		expect,
	}) => {
		expect.assertions(1);

		const luau = [
			"repeat",
			"\tif v == 1 or v == 2 then",
			"\t\tbreak",
			"\tend",
			"\tif (v == 3) or v > 4 or _i == 5 then",
			"\t\tbreak",
			"\tend",
			"\tprint()",
			"until true",
		].join("\n");

		expect(summary(luau)).toStrictEqual([["3:5", "3:15", "6:6"], undefined, false, 1]);
	});

	it("should read the index guard a lowering selects its default with", ({ expect }) => {
		expect.assertions(2);

		const guarded = [
			"repeat",
			"\t_i = -1",
			"\tif _i == -1 then",
			"\t\tif v == 1 then",
			"\t\t\t_i = 0",
			"\t\tend",
			"\tend",
			"\tif _i == -1 then",
			"\t\t_i = 1",
			"\tend",
			"until true",
		].join("\n");
		const unguarded = "repeat\n\tif _i == -1 then\n\t\tprint()\n\t\tprint()\n\tend\nuntil true";

		expect(summary(guarded)).toStrictEqual([["5:6"], 9, true, -1]);
		expect(summary(unguarded)).toStrictEqual([[], undefined, true, -1]);
	});

	it("should read no if another statement owns or that guards another value", ({ expect }) => {
		expect.assertions(1);

		const luau = [
			"repeat",
			"\tif v == 1 then end",
			"\tif _i == 1 then end",
			"\tif v == -1 then end",
			"\tif _i ~= -1 then end",
			"\tif _i == -2 then end",
			"\tif _i == -x then end",
			"\tif f() == -1 then end",
			"\tif not v then end",
			"\tif _i == not 1 then end",
			"until true",
		].join("\n");

		expect(summary(luau, (line) => line !== 3)).toStrictEqual([["5:5"], undefined, false, 2]);
	});
});
