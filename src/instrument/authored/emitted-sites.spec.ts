import { loadLuauParser } from "@isentinel/luau-ast/parser";

import { describe, it } from "vitest";

import { buildSourceMap, type SourceMapSegment } from "#test/helpers/source-map.ts";
import { AUTHORED_FIXTURES } from "#test/helpers/unit/authored-fixtures.ts";
import type { EmittedSites } from "./emitted-sites.ts";
import { linkEmittedSites } from "./emitted-sites.ts";

const parser = loadLuauParser();

function link({ luau, map, source }: { luau: string; map: string; source: string }): EmittedSites {
	const parsed = parser.parse(luau);
	if (!parsed.ok) {
		throw new Error(parsed.errors.join("; "));
	}

	return linkEmittedSites({ luau: parsed.root, luauSource: luau, source, sourceMap: map });
}

function lines(...text: Array<string>): string {
	return `${text.join("\n")}\n`;
}

function lineMap(
	source: string,
	targets: Readonly<Record<number, readonly [line: number, column: number]>>,
): string {
	const segments: Array<SourceMapSegment> = Object.entries(targets).map(
		([generatedLine, [sourceLine, sourceColumn]]) => {
			return {
				generatedColumn: 0,
				generatedLine: Number(generatedLine),
				sourceColumn,
				sourceLine,
			};
		},
	);
	return buildSourceMap({ file: "out.luau", segments, source: "in.ts", sourceContent: source });
}

function siteLines(sites: EmittedSites): Record<number, Array<number>> {
	const byId: Record<number, Array<number>> = {};
	for (const site of sites.statements) {
		(byId[site.id] ??= []).push(site.location.beginLine);
	}

	return byId;
}

function issueText(sites: EmittedSites): Array<string> {
	return sites.issues.map(({ node, reason }) => {
		const { column, line } = sites.plan.positionOf(node.start);
		return `${node.construct} ${String(line)}:${String(column)} ${reason}`;
	});
}

describe(linkEmittedSites, () => {
	it.for(["sloptor", "roblox-ts"] as const)(
		"should start each authored statement at its first emitted operation in %s output",
		(compiler, { expect }) => {
			expect.assertions(3);

			const sites = link(AUTHORED_FIXTURES[compiler].authored);

			expect(siteLines(sites)).toStrictEqual({
				1: [4],
				2: [11],
				3: [12],
				4: [19],
				5: [20],
				6: [25],
				7: [28],
				8: [29],
				9: [57],
				10: [44],
				11: [45],
				12: [52],
				13: [53],
				14: [55],
				15: [102],
				16: [106],
				17: [107],
				18: [108],
				19: [110],
				20: [111],
				21: [114],
				22: [115],
				23: [116],
				24: [121],
				25: [122],
				26: [123],
				27: [125],
			});
			expect(
				[1, 5, 11].map((id) => {
					const { location } = sites.statements.find((site) => site.id === id)!;
					return [location.beginLine, location.endLine];
				}),
			).toStrictEqual([
				[4, 8],
				[20, 24],
				[45, 49],
			]);
			expect(sites.issues).toStrictEqual([]);
		},
	);

	it.for(["sloptor", "roblox-ts"] as const)(
		"should count authored functions at their Luau body and give generated wrappers no id in %s output",
		(compiler, { expect }) => {
			expect.assertions(1);

			const sites = link(AUTHORED_FIXTURES[compiler].authored);

			expect(
				sites.functions.map((site) => {
					return [sites.plan.functions[site.id - 1]!.name, site.bodyFirst.line];
				}),
			).toStrictEqual([
				["nullish", 4],
				["sameLine", 11],
				["declarators", 19],
				["afterThrow", 28],
				["make", 52],
				["constructor", 71],
				["constructor", 102],
				["guarded", 106],
				["left", 108],
				["right", 114],
				["total", 121],
			]);
		},
	);

	it.for(["sloptor", "roblox-ts"] as const)(
		"should report a declarator the %s output erases",
		(compiler, { expect }) => {
			expect.assertions(1);

			expect(issueText(link(AUTHORED_FIXTURES[compiler].erased))).toStrictEqual([
				"VariableDeclarator 2:7 no emitted Luau statement starts it",
			]);
		},
	);

	it("should let mutually exclusive copies of a statement share one counter", ({ expect }) => {
		expect.assertions(2);

		const source = lines("function f(x: number) {", "\tg();", "}");
		const luau = lines(
			"local function f(x)",
			"\tif x == 1 then",
			"\t\tg()",
			"\telse",
			"\t\tg()",
			"\tend",
			"end",
		);
		const sites = link({
			luau,
			map: lineMap(source, { 1: [1, 0], 2: [1, 22], 3: [2, 1], 5: [2, 1] }),
			source,
		});

		expect(siteLines(sites)).toStrictEqual({ 1: [3, 5] });
		expect(sites.issues).toStrictEqual([]);
	});

	it("should report a copy that can run after an earlier copy ran", ({ expect }) => {
		expect.assertions(1);

		const source = lines("function f(x: number) {", "\tg();", "}");
		const luau = lines(
			"local function f(x)",
			"\tif x == 1 then",
			"\t\tg()",
			"\tend",
			"\tg()",
			"end",
		);

		expect(
			issueText(
				link({
					luau,
					map: lineMap(source, { 1: [1, 0], 2: [1, 22], 3: [2, 1], 5: [2, 1] }),
					source,
				}),
			),
		).toStrictEqual([
			"ExpressionStatement 2:1 it can run again after an emitted copy that may have run",
		]);
	});

	it.for([
		[
			"an elseif arm",
			["\tif x == 1 then", "\telseif x == 2 then", "\t\tg()", "\tend", "\tg()"],
			{ 3: [1, 22], 4: [2, 1], 6: [2, 1] },
		],
		[
			"a Luau function that runs no authored function",
			["\tlocal helper = function()", "\t\tg()", "\tend", "\tg()"],
			{ 3: [2, 1], 5: [2, 1] },
		],
	] as const)(
		"should report a copy that can run after a copy in %s ran",
		([, body, targets], { expect }) => {
			expect.assertions(1);

			const source = lines("function f(x: number) {", "\tg();", "}");
			const luau = lines("local function f(x)", ...body, "end");

			expect(
				issueText(
					link({
						luau,
						map: lineMap(source, { 1: [1, 0], 2: [1, 22], ...targets }),
						source,
					}),
				),
			).toStrictEqual([
				"ExpressionStatement 2:1 it can run again after an emitted copy that may have run",
			]);
		},
	);

	it("should give an unmapped line of a nested block to its enclosing statement only", ({
		expect,
	}) => {
		expect.assertions(2);

		const source = lines("function f(x = 1) {", "\tg(x);", "}");
		const luau = lines(
			"local function f(x)",
			"\tif x == nil then",
			"\t\tx = 1",
			"\tend",
			"\tg(x)",
			"end",
		);
		const sites = link({
			luau,
			map: lineMap(source, { 1: [1, 0], 2: [1, 11], 5: [2, 1] }),
			source,
		});

		expect(siteLines(sites)).toStrictEqual({ 1: [5] });
		expect(sites.issues).toStrictEqual([]);
	});

	it("should give a condition only to the site of an else-if statement", ({ expect }) => {
		expect.assertions(1);

		const source = lines("if (a) {", "\tif (b) {", "\t\tc();", "\t}", "}");
		const luau = lines("if a then", "\tif b then", "\t\tc()", "\tend", "end");
		const sites = link({
			luau,
			map: lineMap(source, { 1: [1, 0], 2: [2, 1], 3: [3, 2] }),
			source,
		});

		expect(sites.statements.map((site) => "condition" in site)).toStrictEqual([
			false,
			false,
			false,
		]);
	});

	it("should take an unmapped elseif as the else-if statement of its if", ({ expect }) => {
		expect.assertions(2);

		const source = lines("if (a) {", "\tb();", "} else if (c) {", "\td();", "}");
		const luau = lines("if a then", "\tb()", "elseif c then", "\td()", "end");
		const sites = link({
			luau,
			map: lineMap(source, { 1: [1, 0], 2: [2, 1], 4: [4, 1] }),
			source,
		});

		expect(siteLines(sites)).toStrictEqual({ 1: [1], 2: [2], 3: [3], 4: [4] });
		expect(sites.issues).toStrictEqual([]);
	});

	it("should give an unmapped line of a one-statement function to that statement", ({
		expect,
	}) => {
		expect.assertions(1);

		const source = lines("const run = () => {", "\tg();", "};");
		const luau = lines("local run = function()", "\tg()", "end");

		expect(
			siteLines(link({ luau, map: lineMap(source, { 1: [1, 6] }), source })),
		).toStrictEqual({ 1: [1], 2: [2] });
	});

	it("should leave an unmapped line of a longer function uncounted", ({ expect }) => {
		expect.assertions(1);

		const source = lines("const run = () => {", "\tg();", "\th();", "};");
		const luau = lines("local run = function()", "\tg()", "\th()", "end");

		expect(
			issueText(link({ luau, map: lineMap(source, { 1: [1, 6] }), source })),
		).toStrictEqual([
			"ExpressionStatement 2:1 no emitted Luau statement starts it",
			"ExpressionStatement 3:1 no emitted Luau statement starts it",
		]);
	});

	it("should report an authored function when the unmapped Luau functions cannot be paired", ({
		expect,
	}) => {
		expect.assertions(1);

		const source = lines("call(() => 1);");
		const luau = lines("call(function()", "\treturn 1", "end, function() end)");

		expect(
			issueText(link({ luau, map: lineMap(source, { 1: [1, 0] }), source })),
		).toStrictEqual(["ArrowFunctionExpression 1:5 no emitted Luau function runs it"]);
	});

	it("should report issues in source order", ({ expect }) => {
		expect.assertions(1);

		const source = lines("call(() => 1);", "h();");
		const luau = lines("call(function()", "\treturn 1", "end, function() end)");

		expect(
			issueText(link({ luau, map: lineMap(source, { 1: [1, 0] }), source })),
		).toStrictEqual([
			"ArrowFunctionExpression 1:5 no emitted Luau function runs it",
			"ExpressionStatement 2:0 no emitted Luau statement starts it",
		]);
	});

	it("should pair an unmapped Luau function with the one authored function of its statement", ({
		expect,
	}) => {
		expect.assertions(1);

		const source = lines("call(() => 1);");
		const luau = lines("call(function()", "\treturn 1", "end)");

		expect(
			link({ luau, map: lineMap(source, { 1: [1, 0] }), source }).functions.map(
				(site) => site.id,
			),
		).toStrictEqual([1]);
	});

	it("should neither count nor report ignored items", ({ expect }) => {
		expect.assertions(2);

		const source = lines("// cov ignore next", "function f() {", "\tg();", "}", "h();");
		const luau = lines("local function f()", "\tg()", "end", "h()");
		const sites = link({
			luau,
			map: lineMap(source, { 1: [2, 0], 2: [3, 1], 4: [5, 0] }),
			source,
		});

		expect(siteLines(sites)).toStrictEqual({ 1: [4] });
		expect(sites.functions).toStrictEqual([]);
	});

	it("should give the unmapped temporaries of a field initializer to the field they assign", ({
		expect,
	}) => {
		expect.assertions(2);

		const source = lines("class Box {", "\tsize = compute();", "}");
		const luau = lines(
			"local Box = {}",
			"function Box.constructor(self)",
			"\tlocal total = 0",
			"\ttotal += 1",
			"\tfor i = 1, 2, 1 do",
			"\t\ttotal += i",
			"\tend",
			"\tfor j = 1, 2 do",
			"\tend",
			"\tfor _, v in items do",
			"\tend",
			"\thelper.prepare()",
			"\tself.size = total",
			"end",
		);
		const sites = link({ luau, map: lineMap(source, { 1: [1, 0], 2: [1, 0] }), source });

		expect(siteLines(sites)).toStrictEqual({ 1: [3] });
		expect(sites.issues).toStrictEqual([]);
	});

	it("should stop the field look-ahead at a base constructor call", ({ expect }) => {
		expect.assertions(1);

		const source = lines("class Box extends Base {", "\tsize = compute();", "}");
		const luau = lines(
			"local Box = {}",
			"function Box.constructor(self)",
			"\tlocal total = 0",
			"\tBase.constructor(self)",
			"\tself.size = total",
			"end",
		);

		expect(
			siteLines(link({ luau, map: lineMap(source, { 1: [1, 0], 2: [1, 0] }), source })),
		).toStrictEqual({ 1: [5] });
	});

	it.for([
		[
			"an if-else expression",
			"const pick = flag ? () => 1 : undefined;",
			"local pick = if flag then function() return 1 end else nil",
		],
		[
			"an index expression",
			"const got = table[key(() => 1)];",
			"local got = table[key(function() return 1 end)]",
		],
		[
			"an interpolated string",
			"const text = `$" + "{run(() => 1)}`;",
			"local text = `{run(function() return 1 end)}`",
		],
		["a group", "const value = (() => 1)();", "local value = (function() return 1 end)()"],
		["a list item", "const list = [() => 1];", "local list = { function() return 1 end }"],
		["an indexed assignment", "table[key] = () => 1;", "table[key] = function() return 1 end"],
		["a global assignment", "handler = () => 1;", "handler = function() return 1 end"],
		[
			"an extra assigned value",
			"handler = [1, () => 1];",
			"handler = 1, function() return 1 end",
		],
	] as const)("should pair an unmapped Luau function inside %s", ([, ts, luau], { expect }) => {
		expect.assertions(1);

		const source = lines(ts);

		expect(
			link({ luau: lines(luau), map: lineMap(source, { 1: [1, 0] }), source }).functions.map(
				(site) => site.id,
			),
		).toStrictEqual([1]);
	});

	it("should give the unmapped line of a one-declaration function to its declarator", ({
		expect,
	}) => {
		expect.assertions(1);

		const source = lines("const run = () => {", "\tconst value = g();", "};");
		const luau = lines("local run = function()", "\tlocal value = g()", "end");

		expect(
			siteLines(link({ luau, map: lineMap(source, { 1: [1, 6] }), source })),
		).toStrictEqual({ 1: [1], 2: [2] });
	});

	it("should skip map segments that point at no source position", ({ expect }) => {
		expect.assertions(2);

		const source = lines("g();", "h();");
		const luau = lines("g()", "h()");
		const map = JSON.stringify({
			mappings: "AAAA,C;AA+DA",
			names: [],
			sources: ["in.ts"],
			sourcesContent: [source],
			version: 3,
		});
		const sites = link({ luau, map, source });

		expect(siteLines(sites)).toStrictEqual({ 1: [1] });
		expect(issueText(sites)).toStrictEqual([
			"ExpressionStatement 2:0 no emitted Luau statement starts it",
		]);
	});

	it("should take the declarations a line maps into past a segment on their export", ({
		expect,
	}) => {
		expect.assertions(1);

		const source = lines("export const a = f(), b = g();");
		const luau = lines("local a = f()", "local b = g()");
		const map = buildSourceMap({
			file: "out.luau",
			segments: [
				{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 1 },
				{ generatedColumn: 6, generatedLine: 1, sourceColumn: 7, sourceLine: 1 },
				{ generatedColumn: 0, generatedLine: 2, sourceColumn: 7, sourceLine: 1 },
			],
			source: "in.ts",
		});

		expect(siteLines(link({ luau, map, source }))).toStrictEqual({ 1: [1], 2: [2] });
	});

	it("should take each emitted local of a multi-declarator line for the next open declarator", ({
		expect,
	}) => {
		expect.assertions(1);

		const source = lines("let skipped;", "const a = f(), b = g() ?? 1;");
		const luau = lines(
			"local skipped",
			"local a = f()",
			"local _condition = g()",
			"if _condition == nil then",
			"\t_condition = 1",
			"end",
			"local b = _condition",
		);

		expect(
			siteLines(
				link({
					luau,
					map: lineMap(source, { 1: [1, 0], 2: [2, 0], 3: [2, 0], 4: [2, 0], 7: [2, 0] }),
					source,
				}),
			),
		).toStrictEqual({ 1: [2], 2: [3] });
	});
});
