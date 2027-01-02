import type { AstStat } from "@isentinel/luau-ast/ast";
import { loadLuauParser } from "@isentinel/luau-ast/parser";

import { describe, it } from "vitest";

import { entryRange, functionsOf, nestedBlocks } from "./luau-statements.ts";

const parser = loadLuauParser();

function statements(...source: Array<string>): Array<AstStat> {
	const parsed = parser.parse(`${source.join("\n")}\n`);
	if (!parsed.ok) {
		throw new Error(parsed.errors.join("; "));
	}

	return parsed.root.body;
}

function only(...source: Array<string>): AstStat {
	const [statement] = statements(...source);
	if (statement === undefined) {
		throw new Error("no statement");
	}

	return statement;
}

function namesOf(statement: AstStat): Array<string | undefined> {
	return functionsOf(statement).map((found) => found.name);
}

describe("luau-statements", () => {
	describe(functionsOf, () => {
		it("should name a function after the binding, member or record key that holds it", ({
			expect,
		}) => {
			expect.assertions(6);

			expect(
				namesOf(only("local a, b = (function() end), function() end :: any")),
			).toStrictEqual(["a", "b"]);
			expect(
				namesOf(only("Module.run, other = function() end, function() end")),
			).toStrictEqual(["run", "other"]);
			expect(
				namesOf(only("local t = { go = function() end, function() end }")),
			).toStrictEqual(["go", undefined]);
			expect(namesOf(only("function Module.start() end"))).toStrictEqual(["start"]);
			expect(namesOf(only("local function helper() end"))).toStrictEqual(["helper"]);
			expect(namesOf(statements("local a", "a = function() end")[1]!)).toStrictEqual(["a"]);
		});

		it("should leave a function unnamed when nothing binds it directly", ({ expect }) => {
			expect.assertions(2);

			expect(namesOf(only("local a = call(function() end)"))).toStrictEqual([undefined]);
			expect(namesOf(only("t[1], x = function() end, 1, function() end"))).toStrictEqual([
				undefined,
				undefined,
			]);
		});

		it("should start a function statement at the statement and others at the function", ({
			expect,
		}) => {
			expect.assertions(2);

			expect(functionsOf(only("local function f() end"))[0]!.start).toStrictEqual({
				column: 1,
				line: 1,
			});
			expect(functionsOf(only("call(1, function() end)"))[0]!.start).toStrictEqual({
				column: 9,
				line: 1,
			});
		});

		it("should skip the functions of nested blocks, bodies and elseif conditions", ({
			expect,
		}) => {
			expect.assertions(3);

			const ifStatement = only(
				"if check(function() end) then",
				"\tlocal inner = function() end",
				"elseif check(function() end) then",
				"end",
			);

			expect(functionsOf(ifStatement)).toHaveLength(1);
			expect(
				namesOf(only("local f = function()", "\tlocal g = function() end", "end")),
			).toStrictEqual(["f"]);
			expect(functionsOf(only("do", "\tlocal f = function() end", "end"))).toStrictEqual([]);
		});
	});

	describe(nestedBlocks, () => {
		it("should list the blocks an if or loop runs and none for other statements", ({
			expect,
		}) => {
			expect.assertions(5);

			const [ifElse, ifElseIf, loop, repeat, call] = statements(
				"if a then",
				"\tb()",
				"else",
				"\tc()",
				"end",
				"if a then",
				"\tb()",
				"elseif c then",
				"end",
				"for i = 1, 2 do",
				"end",
				"repeat",
				"until a",
				"call()",
			);

			expect(nestedBlocks(ifElse!)).toHaveLength(2);
			expect(nestedBlocks(ifElseIf!)).toHaveLength(1);
			expect(nestedBlocks(loop!)).toHaveLength(1);
			expect(nestedBlocks(repeat!)).toHaveLength(1);
			expect(nestedBlocks(call!)).toStrictEqual([]);
		});
	});

	describe(entryRange, () => {
		it("should end the entry of a statement at its first function on the same line", ({
			expect,
		}) => {
			expect.assertions(3);

			expect(entryRange(only("local f = function()", "end"))).toStrictEqual({
				from: { column: 1, line: 1 },
				until: { column: 11, line: 1 },
			});
			expect(entryRange(only("call(", "\tfunction() end", ")"))).toStrictEqual({
				from: { column: 1, line: 1 },
				until: { column: 2, line: 3 },
			});
			expect(entryRange(only("local function f() end"))).toStrictEqual({
				from: { column: 1, line: 1 },
				until: { column: 23, line: 1 },
			});
		});
	});
});
