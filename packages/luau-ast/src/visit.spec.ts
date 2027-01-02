import { fromAny } from "@total-typescript/shoehorn";

import { describe, it, vi } from "vitest";

import { astTree as parseBlock } from "#test/helpers/unit/trees";
import type { AstExpr, LuauVisitor } from "./index.ts";
import { visitBlock, visitExpression, visitStatement } from "./visit.ts";

describe("visit", () => {
	describe(visitBlock, () => {
		it("should call visitStatBlock and visitStatBlockEnd around the root", ({ expect }) => {
			expect.assertions(2);

			const root = parseBlock("local x = 1");
			const enter = vi.fn<() => boolean>(() => true);
			const leave = vi.fn<() => void>();

			visitBlock(root, { visitStatBlock: enter, visitStatBlockEnd: leave });

			expect(enter).toHaveBeenCalledExactlyOnceWith(root);
			expect(leave).toHaveBeenCalledExactlyOnceWith(root);
		});

		it("should skip children when visitStatBlock returns false", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock("local x = 1");
			const onLocal = vi.fn<() => boolean>(() => true);

			visitBlock(root, { visitStatBlock: () => false, visitStatLocal: onLocal });

			expect(onLocal).not.toHaveBeenCalled();
		});

		it("should dispatch each statement kind to its callback", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock(
				[
					"local x = 1",
					"x = 2",
					"x += 1",
					"do end",
					"while x do break end",
					"repeat continue until x",
					"for i = 1, 2 do end",
					"for k, v in x do end",
					"if x then elseif x then else end",
					"function x.method() end",
					"local function helper() end",
					"type Alias = number",
					"print(x)",
					"return x",
				].join("\n"),
			);
			const seen: Array<string> = [];
			function see(name: string) {
				return () => {
					seen.push(name);
					return true;
				};
			}

			visitBlock(root, {
				visitStatAssign: see("assign"),
				visitStatBreak: see("break"),
				visitStatCompoundAssign: see("compound"),
				visitStatContinue: see("continue"),
				visitStatExpr: see("expr"),
				visitStatFor: see("for"),
				visitStatForIn: see("forin"),
				visitStatFunction: see("function"),
				visitStatIf: see("if"),
				visitStatLocal: see("local"),
				visitStatLocalFunction: see("localfunction"),
				visitStatRepeat: see("repeat"),
				visitStatReturn: see("return"),
				visitStatTypeAlias: see("typealias"),
				visitStatWhile: see("while"),
			});

			expect(seen).toStrictEqual([
				"local",
				"assign",
				"compound",
				"while",
				"break",
				"repeat",
				"continue",
				"for",
				"forin",
				"if",
				"if",
				"function",
				"localfunction",
				"typealias",
				"expr",
				"return",
			]);
		});
	});

	describe(visitExpression, () => {
		it("should dispatch each expression kind to its callback", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock(
				[
					"local a = 1 + 2",
					"local b = f(a)",
					"local c = true",
					"local d = nil",
					"local e = 3",
					'local s = "text"',
					"local fn = function() end",
					"local g = globalValue",
					"local h = (a)",
					"local i = if a then b else c",
					"local j = t[a]",
					"local k = t.name",
					"local l = f<<T>>",
					"local m = `interp {a}`",
					"local n = a",
					"local o = { 1 }",
					"local p = a :: number",
					"local q = -a",
					"local r = ...",
				].join("\n"),
			);
			const seen = new Set<string>();
			function see(name: string) {
				return () => {
					seen.add(name);
					return true;
				};
			}

			visitBlock(root, {
				visitExprBinary: see("binary"),
				visitExprCall: see("call"),
				visitExprConstantBool: see("bool"),
				visitExprConstantNil: see("nil"),
				visitExprConstantNumber: see("number"),
				visitExprConstantString: see("string"),
				visitExprFunction: see("function"),
				visitExprGlobal: see("global"),
				visitExprGroup: see("group"),
				visitExprIfElse: see("ifelse"),
				visitExprIndexExpr: see("indexexpr"),
				visitExprIndexName: see("indexname"),
				visitExprInstantiate: see("instantiate"),
				visitExprInterpString: see("interp"),
				visitExprLocal: see("local"),
				visitExprTable: see("table"),
				visitExprTypeAssertion: see("assertion"),
				visitExprUnary: see("unary"),
				visitExprVarargs: see("varargs"),
			});

			expect([...seen].sort()).toStrictEqual([
				"assertion",
				"binary",
				"bool",
				"call",
				"function",
				"global",
				"group",
				"ifelse",
				"indexexpr",
				"indexname",
				"instantiate",
				"interp",
				"local",
				"nil",
				"number",
				"string",
				"table",
				"unary",
				"varargs",
			]);
		});

		it("should stop the whole subtree when visitExpr returns false", ({ expect }) => {
			expect.assertions(2);

			const root = parseBlock("local a = 1 + 2");
			const onNumber = vi.fn<() => boolean>(() => true);
			const onEnd = vi.fn<() => void>();

			visitBlock(root, {
				visitExpr: () => false,
				visitExprConstantNumber: onNumber,
				visitExprEnd: onEnd,
			});

			expect(onNumber).not.toHaveBeenCalled();
			expect(onEnd).not.toHaveBeenCalled();
		});

		it("should call visitExprEnd after each expression", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock("local a = 1 + 2");
			const onEnd = vi.fn<() => void>();

			visitBlock(root, { visitExprEnd: onEnd });

			expect(onEnd).toHaveBeenCalledTimes(3);
		});

		it("should call visitExprFunctionEnd after the function body", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock("local fn = function() end");
			const order: Array<string> = [];

			visitBlock(root, {
				visitExprFunctionEnd: () => {
					order.push("functionEnd");
				},
				visitStatBlockEnd: () => {
					order.push("blockEnd");
				},
			});

			expect(order).toStrictEqual(["blockEnd", "functionEnd", "blockEnd"]);
		});

		it("should ignore an expression kind it does not model", ({ expect }) => {
			expect.assertions(1);

			const expression: AstExpr = fromAny({ type: "AstExprError" });
			const onEnd = vi.fn<() => void>();

			visitExpression(expression, { visitExprEnd: onEnd });

			expect(onEnd).toHaveBeenCalledExactlyOnceWith(expression);
		});
	});

	describe(visitStatement, () => {
		it("should ignore a statement kind it does not model", ({ expect }) => {
			expect.assertions(1);

			const visitor: LuauVisitor = {};

			expect(() => {
				visitStatement(fromAny({ type: "AstStatDeclareGlobal" }), visitor);
			}).not.toThrow();
		});

		it("should descend into a block passed as a statement", ({ expect }) => {
			expect.assertions(1);

			const visited: Array<number> = [];
			visitStatement(parseBlock("local a = 1"), {
				visitExprConstantNumber: ({ value }) => {
					visited.push(value);
					return true;
				},
			});

			expect(visited).toStrictEqual([1]);
		});
	});

	describe("skipping children", () => {
		it.for([
			{
				enter: "visitExprBinary",
				leaf: "visitExprConstantNumber",
				source: "local a = 1 + 2",
			},
			{ enter: "visitExprCall", leaf: "visitExprConstantNumber", source: "f(1)" },
			{
				enter: "visitExprFunction",
				leaf: "visitExprConstantNumber",
				source: "local f = function() return 1 end",
			},
			{ enter: "visitExprGroup", leaf: "visitExprConstantNumber", source: "local a = (1)" },
			{
				enter: "visitExprIfElse",
				leaf: "visitExprConstantNumber",
				source: "local a = if b then 1 else 2",
			},
			{
				enter: "visitExprIndexExpr",
				leaf: "visitExprConstantNumber",
				source: "local a = t[1]",
			},
			{ enter: "visitExprIndexName", leaf: "visitExprGlobal", source: "local a = t.x" },
			{ enter: "visitExprInstantiate", leaf: "visitExprGlobal", source: "local a = f<<T>>" },
			{
				enter: "visitExprInterpString",
				leaf: "visitExprConstantNumber",
				source: "local a = `x{1}`",
			},
			{ enter: "visitExprTable", leaf: "visitExprConstantNumber", source: "local a = { 1 }" },
			{ enter: "visitTableItem", leaf: "visitExprConstantNumber", source: "local a = { 1 }" },
			{
				enter: "visitExprTypeAssertion",
				leaf: "visitExprConstantNumber",
				source: "local a = 1 :: number",
			},
			{ enter: "visitExprUnary", leaf: "visitExprConstantNumber", source: "local a = -1" },
			{ enter: "visitStatAssign", leaf: "visitExprConstantNumber", source: "a = 1" },
			{ enter: "visitStatCompoundAssign", leaf: "visitExprConstantNumber", source: "a += 1" },
			{ enter: "visitStatExpr", leaf: "visitExprCall", source: "f(1)" },
			{
				enter: "visitStatFor",
				leaf: "visitExprConstantNumber",
				source: "for i = 1, 2 do end",
			},
			{ enter: "visitStatForIn", leaf: "visitExprGlobal", source: "for k in f do end" },
			{
				enter: "visitStatFunction",
				leaf: "visitExprIndexName",
				source: "function t.m() end",
			},
			{ enter: "visitStatIf", leaf: "visitExprGlobal", source: "if a then end" },
			{ enter: "visitStatLocal", leaf: "visitExprConstantNumber", source: "local a = 1" },
			{
				enter: "visitStatLocalFunction",
				leaf: "visitExprConstantNumber",
				source: "local function f() return 1 end",
			},
			{ enter: "visitStatRepeat", leaf: "visitExprGlobal", source: "repeat until a" },
			{ enter: "visitStatReturn", leaf: "visitExprConstantNumber", source: "return 1" },
			{ enter: "visitStatWhile", leaf: "visitExprGlobal", source: "while a do end" },
		] as const)(
			"should skip children when $enter returns false over `$source`",
			({ enter, leaf, source }, { expect }) => {
				expect.assertions(1);

				const root = parseBlock(source);
				const probe = vi.fn<() => boolean>(() => true);

				visitBlock(root, { [enter]: () => false, [leaf]: probe });

				expect(probe).not.toHaveBeenCalled();
			},
		);
	});

	describe("optional branches", () => {
		it("should visit the step expression when the numeric for has one", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock("for i = 1, 10, 2 do end");
			const onNumber = vi.fn<() => boolean>(() => true);

			visitBlock(root, { visitExprConstantNumber: onNumber });

			expect(onNumber).toHaveBeenCalledTimes(3);
		});

		it("should visit computed table keys", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock("local t = { [a] = 1 }");
			const onGlobal = vi.fn<() => boolean>(() => true);

			visitBlock(root, { visitExprGlobal: onGlobal });

			expect(onGlobal).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ global: "a", type: "AstExprGlobal" }),
			);
		});

		it("should recurse into a plain else block", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock("if a then else b() end");
			const onCall = vi.fn<() => boolean>(() => true);

			visitBlock(root, { visitExprCall: onCall });

			expect(onCall).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({
					func: expect.objectContaining({ global: "b" }),
					type: "AstExprCall",
				}),
			);
		});

		it("should recurse through an elseif chain", ({ expect }) => {
			expect.assertions(1);

			const root = parseBlock("if a then elseif b then elseif c then end");
			const onIf = vi.fn<() => boolean>(() => true);

			visitBlock(root, { visitStatIf: onIf });

			expect(onIf).toHaveBeenCalledTimes(3);
		});
	});

	describe("descent order", () => {
		it.for([
			{ events: "block Binary ConstantNumber ConstantNumber", source: "local a = 1 + 2" },
			{ events: "block Call Global ConstantNumber", source: "f(1)" },
			{
				events: "block Function function block ConstantNumber",
				source: "local f = function() return 1 end",
			},
			{ events: "block Group ConstantNumber", source: "local a = (1)" },
			{
				events: "block IfElse Global ConstantNumber ConstantNumber",
				source: "local a = if b then 1 else 2",
			},
			{ events: "block IndexExpr Global ConstantNumber", source: "local a = t[1]" },
			{ events: "block IndexName Global", source: "local a = t.x" },
			{ events: "block Instantiate Global", source: "local a = f<<T>>" },
			{ events: "block InterpString ConstantNumber", source: "local a = `x{1}`" },
			{ events: "block Table ConstantNumber", source: "local a = { 1 }" },
			{ events: "block TypeAssertion ConstantNumber", source: "local a = 1 :: number" },
			{ events: "block Unary ConstantNumber", source: "local a = -1" },
			{ events: "block Global ConstantNumber", source: "a = 1" },
			{ events: "block Global ConstantNumber", source: "a += 1" },
			{ events: "block ConstantNumber ConstantNumber block", source: "for i = 1, 2 do end" },
			{ events: "block Global block", source: "for k in f do end" },
			{ events: "block IndexName Global function block", source: "function t.m() end" },
			{ events: "block Global block", source: "if a then end" },
			{ events: "block ConstantNumber", source: "local a = 1" },
			{
				events: "block function block ConstantNumber",
				source: "local function f() return 1 end",
			},
			{ events: "block block Global", source: "repeat until a" },
			{ events: "block ConstantNumber", source: "return 1" },
			{ events: "block Global block", source: "while a do end" },
			{ events: "block Table Global ConstantNumber", source: "local t = { [a] = 1 }" },
			{ events: "block Global block block Call Global", source: "if a then else b() end" },
		])("should visit every child in order for $source", ({ events, source }, { expect }) => {
			expect.assertions(1);

			const visited: Array<string> = [];
			visitBlock(parseBlock(source), {
				visitExpr: (node) => {
					visited.push(node.type.replace("AstExpr", ""));
					return true;
				},
				visitExprFunction: () => {
					visited.push("function");
					return true;
				},
				visitStatBlock: () => {
					visited.push("block");
					return true;
				},
			});

			expect(visited).toStrictEqual(events.split(" "));
		});
	});
});
