import type { LuauSpan } from "@isentinel/luau-ast/ast";
import { loadLuauParser } from "@isentinel/luau-ast/parser";

import { describe, it } from "vitest";

import { buildSourceMap } from "#test/helpers/source-map.ts";
import type { CompiledFixture } from "#test/helpers/unit/authored-fixtures.ts";
import { AUTHORED_FIXTURES } from "#test/helpers/unit/authored-fixtures.ts";
import type { BranchProbes } from "./arm-probes.ts";
import { linkAuthoredSites } from "./sites.ts";

const parser = loadLuauParser();
const COMPILERS = ["sloptor", "roblox-ts"] as const;

interface ArmAt {
	armIndex: number;
	branchIndex: number;
}

function link({ luau, map, source }: CompiledFixture): ReturnType<typeof linkAuthoredSites> {
	const parsed = parser.parse(luau);
	if (!parsed.ok) {
		throw new Error(parsed.errors.join("; "));
	}

	return linkAuthoredSites({ luau: parsed.root, luauSource: luau, source, sourceMap: map });
}

function textAt(luau: string, { beginColumn, beginLine, endColumn, endLine }: LuauSpan): string {
	const lines = luau.split("\n");
	return endLine === beginLine
		? lines[beginLine - 1]!.slice(beginColumn - 1, endColumn - 1)
		: lines[beginLine - 1]!.slice(beginColumn - 1);
}

function isAt(at: ArmAt): (probe: Partial<ArmAt>) => boolean {
	return (probe) => probe.armIndex === at.armIndex && probe.branchIndex === at.branchIndex;
}

function probeText(luau: string, { at, branches }: { at: ArmAt; branches: BranchProbes }): string {
	const matches = isAt(at);
	const wrap = branches.wrapProbes.find(matches);
	if (wrap !== undefined) {
		return `wrap(${textAt(luau, wrap.exprLocation)})`;
	}

	const comparison = branches.caseWraps.find(matches);
	if (comparison !== undefined) {
		return `case(${textAt(luau, comparison.exprLocation)})`;
	}

	const implicit = branches.implicitElseProbes.find(matches);
	if (implicit !== undefined) {
		return `else@${String(implicit.endLine)}`;
	}

	const mark = branches.markProbes.find((probe) => "armIndex" in probe && matches(probe));
	return `${String(mark?.kind)}@${String(mark?.line)}`;
}

function describeArms(luau: string, { branches }: ReturnType<typeof link>): Array<string> {
	return branches.branches.map((branch) => {
		const arms = branch.arms.map((arm, offset) => {
			return arm.bodyFirstLine > 0
				? `enter@${String(arm.bodyFirstLine)}`
				: probeText(luau, {
						at: { armIndex: offset + 1, branchIndex: branch.index },
						branches,
					});
		});
		return `${String(branch.index)} ${branch.branchType} ${arms.join(" ")}`;
	});
}

function issuesOf(fixture: CompiledFixture): Array<string> {
	const lines = fixture.source.split("\n");
	return link(fixture).issues.map(({ construct, reason, start }) => {
		let offset = start;
		const line = lines.findIndex((text) => {
			if (offset <= text.length) {
				return true;
			}

			offset -= text.length + 1;
			return false;
		});
		return `${String(line + 1)}:${String(offset + 1)} ${construct}: ${reason}`;
	});
}

function inline(
	source: string,
	{ luau, mapped }: { luau: Array<string>; mapped: Array<[number, number]> },
): CompiledFixture {
	const map = buildSourceMap({
		file: "out.luau",
		segments: mapped.map(([generatedLine, sourceLine], index) => {
			return {
				generatedColumn: 0,
				generatedLine,
				sourceColumn: index === 0 ? 0 : 1,
				sourceLine,
			};
		}),
		source: "in.ts",
	});
	return { luau: `${luau.join("\n")}\n`, map, source };
}

function memberAssignFixture(luau: Array<string>): CompiledFixture {
	return inline("function f(h) {\n\th.f &&= g();\n}\n", {
		luau,
		mapped: luau.slice(0, -1).map((_, index) => [index + 1, index === 0 ? 1 : 2]),
	});
}

const SWITCH_LUAU = ["\trepeat", "\t\tif v == 1 then", "\t\t\tbreak", "\t\tend", "\tuntil true"];

function sourceLineOf(source: ReadonlyArray<string>, line: string): number {
	const at = source.findIndex((text) => text.trim() === `${line.trim()};`);
	return at === -1 ? 2 : at + 1;
}

function switchFixture(clauses: Array<string>, body: Array<string>): CompiledFixture {
	const source = [
		"function f(v) {",
		"\tswitch (v) {",
		"\t\tcase 1:",
		"\t\t\tbreak;",
		...clauses,
		"\t}",
		"}",
		"",
	];
	const mapped = body.map((line, index): [number, number] => {
		return [index + 2, sourceLineOf(source, line)];
	});
	return inline(source.join("\n"), {
		luau: ["local function f(v)", ...body, "end"],
		mapped: [[1, 1], ...mapped],
	});
}

describe(linkAuthoredSites, () => {
	it.for(COMPILERS)(
		"should link every policy row of %s output to a direct site",
		(compiler, { expect }) => {
			expect.assertions(2);

			const fixture = AUTHORED_FIXTURES[compiler].branches;
			const linked = link(fixture);

			expect(linked.issues).toStrictEqual([]);
			expect(describeArms(fixture.luau, linked)).toStrictEqual([
				...EXPECTED_BRANCH_SITES,
				...EXPECTED_SWITCH_SITES[compiler],
			]);
		},
	);

	it.for(COMPILERS)("should link the other lowerings of %s output", (compiler, { expect }) => {
		expect.assertions(2);

		const fixture = AUTHORED_FIXTURES[compiler].lowerings;
		const linked = link(fixture);

		expect(linked.issues).toStrictEqual([]);
		expect(linked.branches.branches.map((branch) => branch.branchType)).toStrictEqual([
			"nullish",
			"nullish",
			"if",
			"binary-expr",
			"binary-expr",
			"binary-expr",
			"binary-expr",
			"binary-expr",
			"optional",
			"cond-expr",
			"cond-expr",
			"cond-expr",
			"optional",
			"switch",
			"switch",
			"default-arg",
			"default-arg",
			"if",
			"optional",
			"binary-expr",
			"nullish",
		]);
	});

	it.for(COMPILERS)(
		"should link each operand of a chain %s output splits between expressions and guards",
		(compiler, { expect }) => {
			expect.assertions(2);

			const fixture = AUTHORED_FIXTURES[compiler].mixedChains;
			const linked = link(fixture);

			expect(linked.issues).toStrictEqual([]);
			expect(describeArms(fixture.luau, linked)).toStrictEqual([
				'1 binary-expr wrap(type(_value) == "number") wrap(value >= 1) wrap(value <= max)',
				'2 binary-expr wrap(fetch.id ~= "") wrap(fetch.status == "Success") enter@13',
				'3 binary-expr wrap(fetch.id == "") wrap(fetch.status ~= "Success") enter@22',
				"4 if enter@36 else@37",
				'5 binary-expr wrap(fetch.id ~= "") wrap(fetch.status == "Success") enter@31',
				'6 binary-expr wrap(fetch.id ~= "") wrap(fetch.status == "Success") enter@43 enter@47 wrap(max >= 1) wrap(max <= 10)',
				'7 binary-expr wrap(type(_value) == "number") wrap(value >= 1) wrap(value <= 10) enter@62',
				'8 binary-expr wrap(type(_value) == "number") enter@73',
				"9 binary-expr wrap(value >= 1) wrap(value <= max)",
				"10 binary-expr wrap(a) wrap(b) enter@80",
				'11 binary-expr wrap(type(_value) == "number") wrap(value >= 1) wrap(identity(a and b))',
				"12 binary-expr wrap(a) wrap(b)",
				"13 if enter@105 else@106",
				'14 binary-expr wrap(type(_value) == "number") wrap(value >= 1) wrap(value <= max)',
			]);
		},
	);

	it.for(COMPILERS)(
		"should link the result operands of a nullish chain %s output writes as a plain or",
		(compiler, { expect }) => {
			expect.assertions(2);

			const fixture = AUTHORED_FIXTURES[compiler].nullishOrChains;
			const linked = link(fixture);

			expect(linked.issues).toStrictEqual([]);
			expect(describeArms(fixture.luau, linked)).toStrictEqual([
				"1 nullish case(settings) wrap(DEFAULT_SETTINGS)",
				"2 nullish case(scene.failure) case(visuals.failure) wrap(effects.failure)",
				"3 if enter@13 else@14",
				"4 nullish case(settings) wrap(fallback)",
				"5 logical-assignment else@35 enter@34",
				"6 nullish case(scene.failure) wrap(self.fallback.failure)",
				"7 nullish case(items) wrap({})",
				"8 nullish case(settings) wrap(DEFAULT_SETTINGS)",
				"9 nullish else@53 after@52",
				"10 nullish else@63 else@62 after@61",
				"11 default-arg else@71 enter@70",
				"12 nullish case(options) wrap({})",
				"13 nullish else@76 after@75",
				"14 default-arg else@84 enter@83",
				"15 binary-expr wrap(options) wrap({})",
			]);
		},
	);

	it("should reject a member logical assignment the fork reads twice and the case a default hides", ({
		expect,
	}) => {
		expect.assertions(1);

		const reread =
			"AssignmentExpression: the emitted Luau reads the target again and stores on both paths";

		expect(issuesOf(AUTHORED_FIXTURES["roblox-ts"].rejected)).toStrictEqual([
			"9:8 SwitchCase: no emitted Luau comparison selects this case",
			`15:14 ${reread}`,
			`16:14 ${reread}`,
			`21:15 ${reread}`,
			`22:15 ${reread}`,
		]);
	});

	it("should count each member logical assignment Sloptor reads once", ({ expect }) => {
		expect.assertions(2);

		const fixture = AUTHORED_FIXTURES.sloptor.rejected;
		const linked = link(fixture);

		expect(linked.issues).toStrictEqual([]);
		expect(describeArms(fixture.luau, linked).slice(1)).toStrictEqual([
			"2 logical-assignment else@36 enter@34",
			"3 logical-assignment else@41 enter@39",
			"4 logical-assignment else@49 enter@47",
			"5 logical-assignment else@54 enter@52",
		]);
	});

	it("should reject the indexed logical assignments the fork reads twice and keep indexed ??=", ({
		expect,
	}) => {
		expect.assertions(2);

		const { getter, nullishGetter } = AUTHORED_FIXTURES["roblox-ts"];
		const reread =
			"AssignmentExpression: the emitted Luau reads the target again and stores on both paths";

		expect(issuesOf(getter)).toStrictEqual([`2:14 ${reread}`, `6:14 ${reread}`]);
		expect(issuesOf(nullishGetter)).toStrictEqual([]);
	});

	it("should count the indexed logical assignments Sloptor reads once", ({ expect }) => {
		expect.assertions(1);

		const { getter, nullishGetter } = AUTHORED_FIXTURES.sloptor;

		expect([...link(getter).issues, ...link(nullishGetter).issues]).toStrictEqual([]);
	});

	it.for([
		{ name: "another value", read: [], store: "\t\th.f = other" },
		{ name: "another target", read: [], store: "\t\th.g = _condition" },
		{ name: "no store", read: [], store: "\t\tprint(_condition)" },
		{ name: "two targets", read: [], store: "\t\th.f, h.g = _condition, 1" },
		{
			name: "a target it did not read",
			read: ["\tlocal _other = 1"],
			store: "\t\th.f = _condition",
		},
		{
			name: "a target it cannot name",
			read: ["\tlocal _condition = H.f"],
			store: "\t\tH.f = _condition",
		},
	])(
		"should reject a member logical assignment whose assigning path stores $name",
		({ read, store }, { expect }) => {
			expect.assertions(1);

			const luau = [
				"local function f(h)",
				"\tlocal _condition = h.f",
				...read,
				"\tif _condition then",
				"\t\t_condition = g()",
				store,
				"\tend",
				"end",
			];
			const fixture = memberAssignFixture(luau);

			expect(issuesOf(fixture)).toStrictEqual([
				"2:6 AssignmentExpression: the emitted Luau reads the target again and stores on both paths",
			]);
		},
	);

	it("should count a member logical assignment that stores the value it read once", ({
		expect,
	}) => {
		expect.assertions(1);

		const luau = [
			"local function f(h)",
			"\tlocal _condition = h.f",
			"\tif _condition then",
			"\t\t_condition = g()",
			"\t\tprint(_condition)",
			"\t\th.f = _condition",
			"\tend",
			"end",
		];
		const fixture = memberAssignFixture(luau);

		expect(issuesOf(fixture)).toStrictEqual([]);
	});

	it("should count a Sloptor default written before a later case where it is selected", ({
		expect,
	}) => {
		expect.assertions(1);

		const fixture = AUTHORED_FIXTURES.sloptor.rejected;

		expect(describeArms(fixture.luau, link(fixture))[0]).toBe(
			'1 switch case(_exp == "a") enter@18 case(_exp == _caseValue)',
		);
	});

	it("should report an if the Luau lowers with an else the TypeScript does not write", ({
		expect,
	}) => {
		expect.assertions(1);

		const fixture = inline("if (a) {\n\tb();\n}\n", {
			luau: ["if a then", "\tb()", "else", "end"],
			mapped: [
				[1, 1],
				[2, 2],
			],
		});

		expect(issuesOf(fixture)).toStrictEqual([
			"1:1 IfStatement: the emitted Luau if has an else the TypeScript does not write",
		]);
	});

	it("should report a decision with no emitted site at its start", ({ expect }) => {
		expect.assertions(1);

		const source = [
			"if (a) {",
			"\tx = b ? c : d;",
			"\ty = e?.f;",
			"\tz = g && h;",
			"\tw = i ?? j;",
			"\tv ??= k;",
			"\tswitch (l) { case 1: }",
			"}",
			"function m(n = 1) {}",
			"",
		].join("\n");
		const fixture = inline(source, {
			luau: ["x = c", "y = e", "z = g", "w = i", "v = k", "local function m(n)", "end"],
			mapped: [
				[1, 2],
				[2, 3],
				[3, 4],
				[4, 5],
				[5, 6],
				[6, 9],
			],
		});

		expect(issuesOf(fixture)).toStrictEqual([
			"1:1 IfStatement: no emitted Luau if selects its block",
			"2:6 ConditionalExpression: no emitted Luau decision selects its expressions",
			"3:6 MemberExpression: no emitted Luau nil check makes this access",
			"4:11 LogicalExpression: no emitted Luau decision evaluates this operand",
			"5:11 LogicalExpression: no emitted Luau decision evaluates this operand",
			"6:4 AssignmentExpression: no emitted Luau check selects the assignment",
			"7:2 SwitchStatement: no emitted Luau switch runs it",
			"9:12 AssignmentPattern: no emitted Luau nil check selects the default",
		]);
	});

	it("should report nothing for an ignored decision with no emitted site", ({ expect }) => {
		expect.assertions(1);

		const fixture = inline("function f() {\n\t// cov ignore next\n\tx = a ? b : c;\n}\n", {
			luau: ["local function f()", "\tx = a", "end"],
			mapped: [
				[1, 1],
				[2, 3],
			],
		});

		expect(issuesOf(fixture)).toStrictEqual([]);
	});

	it("should count no ignored decision, arm or default", ({ expect }) => {
		expect.assertions(2);

		const fixture = inline(
			[
				"function f() {",
				"\t// cov ignore next",
				"\tx = a ? b : c;",
				"\t// cov ignore else",
				"\tif (d) {",
				"\t\te();",
				"\t} else {",
				"\t\tg();",
				"\t}",
				"}",
				"",
			].join("\n"),
			{
				luau: [
					"local function f()",
					"\tx = if a then b else c",
					"\tif d then",
					"\t\te()",
					"\telse",
					"\t\tg()",
					"\tend",
					"end",
				],
				mapped: [
					[1, 1],
					[2, 3],
					[3, 5],
					[4, 6],
					[6, 8],
				],
			},
		);
		const ignoredDefault = switchFixture(
			["\t\t// cov ignore next", "\t\tdefault:"],
			SWITCH_LUAU,
		);

		expect(describeArms(fixture.luau, link(fixture))).toStrictEqual(["1 if enter@4"]);
		expect(describeArms(ignoredDefault.luau, link(ignoredDefault))).toStrictEqual([
			"1 switch case(v == 1)",
		]);
	});

	it("should count a last default at the end of the switch body", ({ expect }) => {
		expect.assertions(1);

		const fixture = switchFixture(["\t\tdefault:"], SWITCH_LUAU);

		expect(describeArms(fixture.luau, link(fixture))).toStrictEqual([
			"1 switch case(v == 1) switch-default@6",
		]);
	});

	it("should report a default no emitted Luau site selects", ({ expect }) => {
		expect.assertions(2);

		const middle = switchFixture(
			["\t\tdefault:", "\t\t\tbreak;", "\t\tcase 2:", "\t\t\tbreak;"],
			[
				...SWITCH_LUAU.slice(0, 4),
				"\t\tif v == 2 then",
				"\t\t\tbreak",
				"\t\tend",
				"\t\tbreak",
				"\tuntil true",
			],
		);
		const unguarded = switchFixture(
			["\t\tdefault:", "\t\t\tx();", "\t\t\ty();"],
			[
				"\trepeat",
				"\t\tlocal _i = 0",
				...SWITCH_LUAU.slice(1, 4),
				"\t\tif _i == -1 then",
				"\t\t\tx()",
				"\t\t\ty()",
				"\t\tend",
				"\tuntil true",
			],
		);
		const reason =
			"5:3 SwitchCase: no emitted Luau site selects a default written before a later case";

		expect(issuesOf(middle)).toStrictEqual([reason]);
		expect(issuesOf(unguarded)).toStrictEqual([reason]);
	});

	it("should link a ternary the Luau lowers to an if statement that assigns its target", ({
		expect,
	}) => {
		expect.assertions(1);

		const fixture = inline("function f() {\n\tlet x = a ? b : c;\n}\n", {
			luau: [
				"local function f()",
				"\tlocal x = q and r",
				"\tif q then",
				"\t\tprint()",
				"\tend",
				"\tif q then",
				"\t\tx = 1",
				"\tend",
				"\tif a then",
				"\t\tx = b",
				"\telse",
				"\t\tx = c",
				"\tend",
				"end",
			],
			mapped: [
				[1, 1],
				[2, 2],
				[3, 2],
				[4, 2],
				[6, 2],
				[7, 2],
				[9, 2],
				[10, 2],
				[12, 2],
			],
		});

		expect(describeArms(fixture.luau, link(fixture))).toStrictEqual([
			"1 cond-expr enter@10 enter@12",
		]);
	});

	it("should report a lowered chain whose start or end the Luau does not write", ({ expect }) => {
		expect.assertions(1);

		const fixture = inline("function f() {\n\tz = g() && h;\n\tw = i() ?? j;\n}\n", {
			luau: [
				"local function f()",
				"\tlocal _z, _w",
				"\tlocal _a, _b = 1, 2",
				"\tif _z then",
				"\t\t_z = h",
				"\tend",
				"\ty = 1",
				"\tif _w == nil then",
				"\t\tprint()",
				"\tend",
				"end",
			],
			mapped: [
				[1, 1],
				[3, 2],
				[4, 2],
				[5, 2],
				[7, 3],
				[8, 3],
				[9, 3],
			],
		});

		expect(issuesOf(fixture)).toStrictEqual([
			"2:13 LogicalExpression: no emitted Luau expression starts its first operand",
			"3:13 LogicalExpression: the emitted Luau does not assign the last operand where the chain ends",
		]);
	});

	it("should report an if chain once, at the member the Luau does not chain", ({ expect }) => {
		expect.assertions(3);

		const unchained = inline("if (a) {\n}\nelse\n\tif (b) {\n\t}\n", {
			luau: ["if a then", "\tif b then", "\tend", "end"],
			mapped: [
				[1, 1],
				[2, 4],
			],
		});
		const missing = inline("if (a) {\n} else if (b) {\n}\n", {
			luau: ["x()"],
			mapped: [[1, 1]],
		});
		const called = inline("function f() {\n\tswitch (g()) {\n\t\tcase 1:\n\t}\n}\n", {
			luau: [
				"local function f()",
				"\trepeat",
				"\t\tif g() == 1 then",
				"\t\tend",
				"\tuntil true",
				"end",
			],
			mapped: [
				[1, 1],
				[2, 2],
				[3, 3],
			],
		});

		expect(issuesOf(unchained)).toStrictEqual([
			"4:2 IfStatement: the emitted Luau if does not follow the previous one of its chain",
		]);
		expect(issuesOf(missing)).toStrictEqual([
			"1:1 IfStatement: no emitted Luau if selects its block",
		]);
		expect(issuesOf(called)).toStrictEqual([
			"2:2 SwitchStatement: no emitted Luau switch runs it",
		]);
	});
});

const EXPECTED_BRANCH_SITES = [
	"1 if enter@4 enter@5 enter@7",
	"2 if enter@13 enter@15 else@16",
	"3 cond-expr wrap(left()) wrap(right())",
	"4 binary-expr wrap(left()) enter@25",
	"5 binary-expr wrap(left()) enter@32",
	"6 nullish else@43 else@42 after@41",
	"7 optional else@53 enter@49",
	"8 optional else@52 enter@51",
	"9 optional else@60 enter@59",
	"10 optional else@70 enter@66",
	"11 optional else@69 enter@68",
	"12 logical-assignment else@78 enter@77",
	"13 logical-assignment else@84 enter@83",
	"14 logical-assignment else@89 enter@88",
	"15 logical-assignment else@95 enter@94",
	"16 default-arg else@101 enter@100",
	"17 default-arg else@104 enter@103",
	"18 default-arg else@112 enter@111",
	"19 default-arg else@116 enter@115",
	'20 switch case(value == "a") case(value == "b") case(value == "c") switch-default@131',
];

const EXPECTED_SWITCH_SITES = {
	"roblox-ts": [
		'21 switch case(value == "a") case(value == (label()))',
		"22 if enter@149 else@150",
	],
	"sloptor": ['21 switch case(_exp == "a") case(_exp == _caseValue)', "22 if enter@151 else@152"],
};
