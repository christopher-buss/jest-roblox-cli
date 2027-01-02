import type { AstExpr } from "@isentinel/luau-ast/ast";

import { describe, it } from "vitest";

import { conditionOf, ifIn, parseLuau } from "#test/helpers/unit/luau-parse.ts";
import {
	chainOperands,
	guardOf,
	initialValue,
	lastAssignment,
	lastValueOf,
	localName,
	precedingInit,
	soleItem,
	ternaryElse,
} from "./luau-shapes.ts";

function initBefore(previous: string): string | undefined {
	const block = parseLuau(`local _v, _w\n${previous}\nif _v then end\n`);
	const init = precedingInit({ block, index: 2 }, "_v");
	return init && previous.slice(init.location.beginColumn - 1, init.location.endColumn - 1);
}

function spanText(luau: string, { location }: AstExpr): string {
	return luau
		.split("\n")
		[location.beginLine - 1]!.slice(location.beginColumn - 1, location.endColumn - 1);
}

function initialIn(source: string): string | undefined {
	const luau = `local _v, _w\n${source}\n`;
	const initial = initialValue(parseLuau(luau).body[1]!);
	return initial && `${initial.subject} ${spanText(luau, initial.value)}`;
}

function lastValueIn(body: string): string | undefined {
	const luau = `local _v, _w\nif _v then\n\t${body}\nend\n`;
	const value = lastValueOf(ifIn(parseLuau(luau), 1).thenbody, "_v");
	return value && spanText(luau, value);
}

describe("luau-shapes", () => {
	describe(guardOf, () => {
		it.for([
			["x == nil", { isNegated: false, subject: "x", test: "nil" }],
			["(x.f ~= nil)", { isNegated: false, subject: "x.f", test: "present" }],
			["x.a.b == nil", { isNegated: false, subject: "x.a.b", test: "nil" }],
			["(x) == nil", { isNegated: false, subject: "x", test: "nil" }],
			["g.a == nil", undefined],
			["x[1] == nil", undefined],
			["x[y] == nil", { isNegated: false, subject: "x[y]", test: "nil" }],
			["x[y].a == nil", { isNegated: false, subject: "x[y].a", test: "nil" }],
			["x[g] == nil", undefined],
			["g[x] == nil", undefined],
			["x", { isNegated: false, subject: "x", test: "truthy" }],
			["not x", { isNegated: true, subject: "x", test: "truthy" }],
			[
				'x ~= 0 and x == x and x ~= "" and x',
				{ isNegated: false, subject: "x", test: "truthy" },
			],
			["not (x == nil)", undefined],
			["g == nil", undefined],
			["x == 1", undefined],
			["x < y", undefined],
			["x and y", undefined],
			["y == y and x", undefined],
			["x == y and x", undefined],
			["x ~= 1 and x", undefined],
			["x ~= 0 and x > 0 and x", undefined],
			["-x", undefined],
			["x < nil", undefined],
			["x == x or x", undefined],
			['x ~= "a" and x', undefined],
			["x > 0 and x", undefined],
			["f() and x", undefined],
			["x and f()", undefined],
		] as const)("should read %s", ([expression, expected], { expect }) => {
			expect.assertions(1);

			expect(guardOf(conditionOf(expression))).toStrictEqual(expected);
		});
	});

	describe(localName, () => {
		it("should name only a local", ({ expect }) => {
			expect.assertions(2);

			expect(localName(conditionOf("((x :: any))"))).toBe("x");
			expect(localName(conditionOf("x.a"))).toBeUndefined();
		});
	});

	describe(chainOperands, () => {
		it("should flatten one operator and keep the others whole", ({ expect }) => {
			expect.assertions(1);

			expect(chainOperands(conditionOf("x or (y and x) or y"), "Or")).toHaveLength(3);
		});
	});

	describe(soleItem, () => {
		it("should return the only item of a list of one", ({ expect }) => {
			expect.assertions(2);

			expect(soleItem([1])).toBe(1);
			expect(soleItem([1, 2])).toBeUndefined();
		});
	});

	describe(precedingInit, () => {
		it.for([
			["local _v = f()", "f()"],
			["_v = f()", "f()"],
			["local _w = f()", undefined],
			["local _v, _w = f()", undefined],
			["_w = f()", undefined],
			["_v, _w = f(), g()", undefined],
			["g.v = f()", undefined],
			["print()", undefined],
		] as const)(
			"should read the value %s gives the guarded local",
			([previous, expected], { expect }) => {
				expect.assertions(1);

				expect(initBefore(previous)).toBe(expected);
			},
		);

		it("should read no value before an elseif", ({ expect }) => {
			expect.assertions(1);

			expect(precedingInit({ block: undefined, index: 0 }, "_v")).toBeUndefined();
		});
	});

	describe(lastAssignment, () => {
		it.for([
			["_v = f()", true],
			["_v.x = f()", false],
			["_w = f()", false],
			["_v, _w = f(), g()", false],
			["print()", false],
		] as const)(
			"should find the assignment %s ends a guard with",
			([body, expected], { expect }) => {
				expect.assertions(1);

				const statement = ifIn(
					parseLuau(`local _v, _w\nif _v == nil then\n\t${body}\nend\n`),
					1,
				);

				expect(lastAssignment(statement.thenbody, "_v") !== undefined).toBe(expected);
			},
		);
	});

	describe(initialValue, () => {
		it.for([
			["local _v = f()", "_v f()"],
			["_v = f()", "_v f()"],
			["local _v, _w = f()", undefined],
			["local _v", undefined],
			["_v.x = f()", undefined],
			["_v, _w = f(), g()", undefined],
			["print()", undefined],
		] as const)("should read the local and value %s sets", ([source, expected], { expect }) => {
			expect.assertions(1);

			expect(initialIn(source)).toBe(expected);
		});
	});

	describe(lastValueOf, () => {
		it.for([
			["_v = f()\n\t_v = g()\n\tprint()", "g()"],
			["_v = f()\n\t_w = g()", "f()"],
			["local _v = f()", undefined],
			["_v.x = f()", undefined],
		] as const)(
			"should read the last value a block assigns in %s",
			([body, expected], { expect }) => {
				expect.assertions(1);

				expect(lastValueIn(body)).toBe(expected);
			},
		);
	});

	describe(ternaryElse, () => {
		it.for([
			["if a then _v = 1 else _v = 2 end", true],
			["if a then _v = 1 else _w = 2 end", false],
			["if a then _v = 1 end", false],
			["if a then _v = 1 elseif b then _v = 2 end", false],
			["if a then print() else _v = 2 end", false],
			["if a then print() else print() end", false],
			["if a then _v, _w = 1, 2 else _v = 2 end", false],
		] as const)("should read %s as a lowered ternary", ([luau, expected], { expect }) => {
			expect.assertions(1);

			const statement = ifIn(parseLuau(`local _v, _w\n${luau}\n`), 1);

			expect(ternaryElse(statement) !== undefined).toBe(expected);
		});
	});
});
