import { type } from "arktype";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import { startFakeOpenCloudServerAsync } from "#test/helpers/e2e/fake-open-cloud/fake-open-cloud.ts";
import {
	buildPassingJestOutput,
	createFixtureSandbox,
	createOpenCloudEnvironment,
	readJsonSync,
	rojoOnPath,
	RUN_TIMEOUT_MS,
	runCliAsync,
} from "#test/helpers/e2e/helpers.ts";
import { readLuauTree } from "#test/helpers/luau/lute-harness.ts";
import { buildSourceMap } from "#test/helpers/source-map.ts";

const LUAU_FIXTURE_PATH = path.resolve(__dirname, "../fixtures/luau-project");
const COVERAGE_FIXTURES_PATH = path.resolve(__dirname, "../../fixtures/coverage-pipeline");
const AUTHORED_FIXTURES_PATH = path.resolve(__dirname, "../../fixtures/authored-coverage");
const RUNTIME_LIB_REQUIRE =
	'require(game:GetService("ReplicatedStorage"):WaitForChild("rbxts_include"):WaitForChild("RuntimeLib"))';
const RUNTIME_LIB_STUB = `{
	try = function(body, _, finally)
		local ok, failure = pcall(body)
		finally()
		if not ok then
			error(failure, 0)
		end
	end,
}`;

const BRANCH_COUNTS = '__b[1][1] .. "," .. __b[1][2] .. "," .. __b[2][1] .. "," .. __b[2][2]';
const KEPT_ARMS =
	'#__b[1] .. ":" .. __b[1][1] .. "," .. #__b[2] .. ":" .. __b[2][1] .. "," .. __b[2][2]';

const rawFileSchema = type({
	"b": ["number[][]", "=", () => []],
	"f?": "number[]",
	"s": "number[]",
});
const coverageMapSchema = type({
	branchMap: type({ "[string]": { locations: type({ start: { line: "number" } }).array() } }),
	statementMap: type({ "[string]": { start: { line: "number" } } }),
});
const locationSchema = type({
	end: { column: "number", line: "number" },
	start: { column: "number", line: "number" },
});
const reportSchema = type({
	"[string]": {
		b: "Record<string, number[]>",
		branchMap: type({ "[string]": { locations: locationSchema.array() } }),
		s: "Record<string, number>",
	},
});
const attributionSchema = type({ credited: "Record<string, number[]>", hits: rawFileSchema });
const authoredMapSchema = type({
	authored: {
		branches: type({ "[string]": { construct: "string", location: locationSchema } }),
		functions: type({ "[string]": { name: "string" } }),
		statements: type({ "[string]": { location: locationSchema } }),
	},
});

type RawFile = typeof rawFileSchema.infer;
type CoverageMap = typeof coverageMapSchema.infer;
type Report = typeof reportSchema.infer;
type Compiler = (typeof COMPILERS)[number];

interface AuthoredBuild {
	names?: ReadonlyArray<string>;
	origin?: "generated" | "native";
}

const COMPILERS = ["sloptor", "roblox-ts"] as const;

const ATTEMPT = `local function attempt(name, ...)
	local results = table.pack(pcall(M[name], ...))
	local shown = {}
	for index = 1, results.n do
		shown[index] = if results[index] == M.sentinel then "sentinel" else tostring(results[index])
	end
	print(name .. ": " .. table.concat(shown, " ") .. " #" .. results.n)
end
`;

const EXPRESSION_CALLS = `${ATTEMPT}
attempt("both", false)
attempt("both", true)
attempt("either", true)
attempt("either", false)
attempt("pick", true)
attempt("nested", false, true, nil)
attempt("nested", true, false, false)
attempt("spread", false)
attempt("identity")
attempt("halt")
print(table.concat(M.log, ","))
`;

const STATEMENT_CALLS = `${ATTEMPT}
for _, n in { 1, 2, 3, 5, 4 } do
	attempt("classify", n)
	DUMP()
end
attempt("toggle", true)
attempt("toggle", false)
attempt("guarded", 1)
attempt("sized", 0)
`;

const SWITCH_LUAU = `local function pick(value)
	if value == "a" then
		return 1
	end
	if value == "b" then
		return 2
	end
	if value == "c" then
		return 3
	end
	if value ~= nil then
		return 4
	end
	return 0
end
return { pick = pick }
`;

const SWITCH_CALLS = `print(M.pick("a"), M.pick("b"), M.pick("c"), M.pick("d"), M.pick(nil))
`;

const STATEMENT_ARMS_TESTS = `test("failing", function()
	M.fail(1)
end)
test("empty elseif", function()
	M.classify(2)
end)
test("no-op", function() end)`;

const SHOW = `local function show(label, ...)
	local parts = { label, tostring(select("#", ...)) }
	for index = 1, select("#", ...) do
		local value = select(index, ...)
		table.insert(parts, if type(value) == "table" then "table" else tostring(value))
	end
	print(table.concat(parts, " "))
end
`;

const AUTHORED_CALLS = `${SHOW}
local function attempt(body, ...)
	show("attempt", pcall(body, ...))
	DUMP()
end
local function none()
	print("call none")
end
local function fail()
	print("call fail")
	error("fail", 0)
end
local function one()
	print("call one")
	return 1
end
DUMP()
show("nullish", M.nullish(false, none))
show("nullish", M.nullish(false, none))
show("nullish", M.nullish(nil, none))
DUMP()
attempt(M.sameLine, fail, 1, none)
attempt(M.declarators, fail, one)
attempt(M.declarators, one, fail)
M.Fields.failing = "first"
attempt(M.Fields.new)
M.Fields.failing = "second"
attempt(M.Fields.new)
M.Fields.failing = "explicit"
attempt(M.ExplicitAfterField.new)
M.Fields.failing = ""
attempt(function()
	M.Explicit.new()
	M.Synthetic.new()
end)
attempt(M.guarded, "right")
attempt(M.guarded, "left")
attempt(M.total, {})
attempt(M.total, { 1, 2 })
`;

const AUTHORED_DELTAS: ReadonlyArray<Record<"functions" | "statements", Record<string, number>>> = [
	{ functions: {}, statements: { 'static failing = "";': 1 } },
	{ functions: { nullish: 3 }, statements: { "return value ?? rhs();": 3 } },
	{ functions: { sameLine: 1 }, statements: { "first();": 1 } },
	{ functions: { declarators: 1 }, statements: { "a = f()": 1 } },
	{ functions: { declarators: 1 }, statements: { "a = f()": 1, "b = g() ?? 1": 1 } },
	{
		functions: { make: 1 },
		statements: {
			"error(name);": 1,
			'first = Fields.make("first");': 1,
			"if (name === Fields.failing) {": 1,
		},
	},
	{
		functions: { make: 2 },
		statements: {
			"error(name);": 1,
			'first = Fields.make("first");': 1,
			"if (name === Fields.failing) {": 2,
			"return 1;": 1,
			'second = Fields.make("second") ?? 0;': 1,
		},
	},
	{
		functions: { constructor: 1, make: 1 },
		statements: {
			"error(name);": 1,
			"if (name === Fields.failing) {": 1,
			'value = Fields.make("explicit");': 1,
		},
	},
	{ functions: { constructor: 1 }, statements: {} },
	{
		functions: { guarded: 1, right: 1 },
		statements: {
			'if (pick === "left") left();': 1,
			'if (pick === "right") right();': 1,
			"left = () => {": 1,
			"right();": 1,
			"right = () => {}": 1,
			"try {": 1,
		},
	},
	{
		functions: { guarded: 1, left: 1 },
		statements: {
			'error("left");': 1,
			'if (pick === "left") left();': 1,
			'if (pick === "right") right();': 1,
			"left();": 1,
			"left = () => {": 1,
			"right = () => {}": 1,
			"try {": 1,
		},
	},
	{
		functions: { total: 1 },
		statements: { "for (const item of items) {": 1, "return sum;": 1, "sum = 0": 1 },
	},
	{
		functions: { total: 1 },
		statements: {
			"for (const item of items) {": 1,
			"return sum;": 1,
			"sum += item;": 2,
			"sum = 0": 1,
		},
	},
	{ functions: {}, statements: {} },
];

const BRANCH_CALLS = `${SHOW}
local function fail()
	print("call fail")
	error("fail", 0)
end
local function ret(value)
	return function()
		print("call ret " .. tostring(value))
		return value
	end
end
local function named(name)
	return function()
		print("call " .. name)
	end
end
local none = named("none")
show("chain", M.chain(3))
show("chain", M.chain(2))
show("chain", M.chain(0))
show("open", M.open(1))
show("open", M.open(0, ret(false)))
show("open", pcall(M.open, 0, fail))
show("pick", pcall(M.pick, true, fail, ret(2)))
show("pick", M.pick(false, ret(1), ret(2)))
show("both", M.both(ret(false), fail))
show("both", pcall(M.both, ret(true), fail))
show("either", M.either(ret(true), fail))
show("either", pcall(M.either, ret(false), fail))
show("coalesce", M.coalesce(ret(false), fail, fail))
show("coalesce", M.coalesce(ret(nil), ret(false), fail))
show("coalesce", M.coalesce(ret(nil), ret(nil), ret(true)))
show("coalesce", M.coalesce(ret(nil), ret(nil), ret(false)))
show("coalesce", M.coalesce(ret(nil), ret(nil), ret(nil)))
show("coalesce", pcall(M.coalesce, fail, fail, fail))
show("coalesce", pcall(M.coalesce, ret(nil), fail, fail))
show("coalesce", pcall(M.coalesce, ret(nil), ret(nil), fail))
show("property", M.property(nil))
show("property", M.property({}))
show("property", M.property({ inner = { value = 1 } }))
show("index", M.index(nil, 0))
show("index", M.index({ 5 }, 0))
print("## call")
show("call", M.call(nil, ret("argument")))
show("call", M.call({}, ret("argument")))
show("call", M.call({ method = none }, ret("argument")))
print("## assign")
show("assign", M.assign(false, ret(1)))
show("assign", M.assign(nil, ret(1)))
show("assign", M.assign(1, ret(2)))
show("assignField", M.assignField({}, ret(1)))
show("assignField", M.assignField({ field = false }, ret(1)))
show("parameter", M.parameter(nil, nil))
show("parameter", M.parameter(false))
show("destructure", pcall(M.destructure, {}, fail))
show("destructure", M.destructure({ first = 1, second = false }, ret("made")))
print("## stacked")
for _, value in { "a", "a", "c", "z" } do
	show("stacked", M.stacked(value, named("shared"), named("other")))
end
print("## computed")
show("computed", M.computed("a", ret("label")))
show("computed", M.computed("x", ret("x")))
show("computed", M.computed("q", ret("x")))
print("## loop")
show("loop", M.loop({ 1, -1, 20 }))
`;

const IGNORED_CALLS = `${SHOW}
local function ret(value)
	return function()
		print("call ret " .. tostring(value))
		return value
	end
end
show("ignored", M.ignored(2, ret(0)))
show("ignored", M.ignored(1, ret(5)))
show("ignored", M.ignored(0, ret(6)))
`;

const BRANCH_ARM_COUNTS = [
	"IfStatement@2 1,1,1",
	"IfStatement@12 1,0,1",
	"ConditionalExpression@21 1,1",
	"LogicalExpression@25 2,1",
	"LogicalExpression@29 2,1",
	"LogicalExpression@33 1,1,3",
	"MemberExpression@42 1,2",
	"MemberExpression@42 1,1",
	"MemberExpression@46 1,1",
	"MemberExpression@50 1,2",
	"CallExpression@50 1,1",
	"AssignmentExpression@55 1,2",
	"AssignmentExpression@57 2,1",
	"AssignmentExpression@59 2,1",
	"AssignmentExpression@64 1,1",
	"AssignmentPattern@68 1,1",
	"AssignmentPattern@68 0,2",
	"AssignmentPattern@73 1,1",
	"AssignmentPattern@73 1,0",
	"SwitchStatement@78 2,0,1,1",
	"SwitchStatement@90 1,1",
	"IfStatement@102 2,1",
];

const AUTHORED_TESTS = `test("nullish", function()
	M.nullish(1, function() end)
end)
test("total", function()
	M.total({ 5 })
end)`;

const GETTER_CALLS = `local function observe(name, ...)
	local reads, calls, writes = 0, 0, {}
	local values = { ... }
	local holder = setmetatable({}, {
		__index = function()
			reads += 1
			return values[reads]
		end,
		__newindex = function(_, _, value)
			table.insert(writes, tostring(value))
		end,
	})
	M[name](holder, "key", function()
		calls += 1
		return 11
	end)
	print(name .. ": reads " .. reads .. " calls " .. calls .. " writes " .. table.concat(writes, ","))
end
`;

const LOGICAL_GETTER_CALLS = `${GETTER_CALLS}
observe("andAssign", 7, false)
observe("orAssign", 7, false)
`;

const NULLISH_GETTER_CALLS = `${GETTER_CALLS}
observe("nullishAssign", 7, nil)
observe("nullishAssign", false, nil)
observe("nullishAssign", nil, 7)
`;

const MIXED_CHAIN_CALLS = `${SHOW}
local evidence = { fetched = { "seen" } }
local empty = { id = "", status = "Success" }
local failed = { id = "a", status = "Fail" }
local seen = { id = "seen", status = "Success" }
local new = { id = "new", status = "Success" }
show("guardThenInline", M.guardThenInline("x", 5), M.guardThenInline(0, 5), M.guardThenInline(3, 5), M.guardThenInline(9, 5))
for _, name in { "inlineThenGuard", "orInlineThenGuard", "ifInlineThenGuard" } do
	show(name, M[name](evidence, empty), M[name](evidence, failed), M[name](evidence, seen), M[name](evidence, new))
end
show("inlineGuardInline", M.inlineGuardInline(evidence, new, "x"), M.inlineGuardInline(evidence, new, 0), M.inlineGuardInline(evidence, new, 5), M.inlineGuardInline(evidence, empty, 5))
show("guardInlineGuard", M.guardInlineGuard(evidence, new, "x"), M.guardInlineGuard(evidence, new, 0), M.guardInlineGuard(evidence, new, 20), M.guardInlineGuard(evidence, new, 5), M.guardInlineGuard(evidence, seen, 5))
show("nestedRight", M.nestedRight("x", 5), M.nestedRight(3, 5), M.nestedRight(9, 5))
show("nestedFirst", M.nestedFirst(evidence, new, false, true), M.nestedFirst(evidence, new, true, false), M.nestedFirst(evidence, new, true, true), M.nestedFirst(evidence, seen, true, true))
show("nestedCall", M.nestedCall("x", true, true), M.nestedCall(0, true, true), M.nestedCall(3, false, true), M.nestedCall(3, true, true))
show("ifGuardThenInline", M.ifGuardThenInline("x", 5), M.ifGuardThenInline(0, 5), M.ifGuardThenInline(3, 5), M.ifGuardThenInline(9, 5))
`;

const NULLISH_OR_CALLS = `${SHOW}
local function code(failure)
	return if failure then failure.code else nil
end
local function source(value)
	return { failure = { code = value } }
end
show("pair", M.pair().size, M.pair({ size = 2 }).size)
show("triple", code(M.triple(source(1), {}, {})), code(M.triple({}, source(2), {})), code(M.triple({}, {}, source(3))), code(M.triple({}, {}, {})))
show("ifTest", M.ifTest({ size = 1 }), M.ifTest(nil, { size = 1 }), M.ifTest())
local holder = M.Holder.new(source(9))
show("assign", code(holder:assign(source(1))), code(holder:assign({})), code(M.Holder.new(source(9)):assign({})), code(M.Holder.new({}):assign({})))
show("iterate", M.iterate({ 1, 2 }), M.iterate())
show("argument", M.argument(), M.argument({ size = 4 }))
show("guards", M.guards(false), M.guards())
show("mixed", M.mixed(nil, false), M.mixed(nil, nil, nil), M.mixed({ size = 5 }))
show("destructure", M.destructure(), M.destructure({ scale = 5, size = 1 }), M.destructure({ size = 4 }))
show("destructureOr", M.destructureOr(), M.destructureOr({ scale = 7 }))
`;

const LOGICAL_GETTER_SOURCE_EVENTS = [
	"andAssign: reads 1 calls 1 writes 11",
	"orAssign: reads 1 calls 0 writes",
];

const MEMBER_REREAD =
	"AssignmentExpression: the emitted Luau reads the target again and stores on both paths";

const MIDDLE_DEFAULT_CALLS = `local calls = 0
local result = M.middle("c", function()
	calls += 1
	return "c"
end)
print("middle: " .. tostring(result) .. " label calls " .. calls)
`;

const MATH_TS = "export function add(a: number, b: number): number {\n\treturn a + b;\n}\n";
const MATH_LUAU = "local function add(a, b)\n\treturn a + b\nend\nreturn {\n\tadd = add,\n}\n";
const MATH_CALLS = "print(M.add(1, 2), M.add(3, 4), M.add(5, 6))\n";

interface AuthoredLabels {
	functions: Array<string>;
	statements: Array<string>;
}

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function writeMixedBuild(sandbox: string): void {
	const mathMap = buildSourceMap({
		file: "math.luau",
		segments: [
			{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 1 },
			{ generatedColumn: 1, generatedLine: 2, sourceColumn: 1, sourceLine: 2 },
			{ generatedColumn: 0, generatedLine: 3, sourceColumn: 0, sourceLine: 3 },
		],
		source: "math.ts",
		sourceContent: MATH_TS,
	});
	const switchMap = buildSourceMap({
		file: "switch.luau",
		segments: [{ generatedColumn: 0, generatedLine: 1, sourceColumn: 0, sourceLine: 1 }],
		source: "switch.ts",
	});
	const files: Record<string, string> = {
		"src/math.luau": MATH_LUAU,
		"src/math.luau.map": mathMap,
		"src/math.ts": MATH_TS,
		"src/switch.luau": SWITCH_LUAU,
		"src/switch.luau.map": switchMap,
		"src/switch.ts": "export {};\n",
	};
	for (const [relative, contents] of Object.entries(files)) {
		fs.writeFileSync(path.join(sandbox, relative), contents);
	}

	fs.rmSync(path.join(sandbox, "jest.config.luau"));
	const coverageOwnership = {
		complete: true,
		files: [
			{ origin: "native", path: "src/switch.luau" },
			{
				origin: "generated",
				path: "src/math.luau",
				sha256: sha256(MATH_LUAU),
				source: { path: "src/math.ts", sha256: sha256(MATH_TS) },
				sourceMap: { path: "src/math.luau.map", sha256: sha256(mathMap) },
			},
		],
	};
	fs.writeFileSync(
		path.join(sandbox, "jest.config.json"),
		JSON.stringify({ placeFile: "game.rbxl", test: { coverageOwnership } }),
	);
}

function writeAuthoredBuild(
	sandbox: string,
	compiler: Compiler,
	{ names = ["authored"], origin = "generated" }: AuthoredBuild = {},
): void {
	function copy(from: string, to: string): string {
		const fixture = path.join(AUTHORED_FIXTURES_PATH, from);
		fs.copyFileSync(fixture, path.join(sandbox, to));
		return sha256(fs.readFileSync(fixture, "utf-8"));
	}

	fs.rmSync(path.join(sandbox, "jest.config.luau"));
	const coverageOwnership = {
		complete: true,
		files: names.map((name) => {
			const luau = copy(`${compiler}/${name}.luau`, `src/${name}.luau`);
			const sourceMap = copy(`${compiler}/${name}.luau.map`, `src/${name}.luau.map`);
			const source = copy(`src/${name}.ts`, `src/${name}.ts`);
			return origin === "native"
				? { origin, path: `src/${name}.luau` }
				: {
						origin,
						path: `src/${name}.luau`,
						sha256: luau,
						source: { path: `src/${name}.ts`, sha256: source },
						sourceMap: { path: `src/${name}.luau.map`, sha256: sourceMap },
					};
		}),
	};
	fs.writeFileSync(
		path.join(sandbox, "jest.config.json"),
		JSON.stringify({ placeFile: "game.rbxl", test: { coverageOwnership } }),
	);
}

function countsByLabel(
	labels: ReadonlyArray<string>,
	counts: ReadonlyArray<number>,
	before: ReadonlyArray<number> = [],
): Record<string, number> {
	return Object.fromEntries(
		labels.flatMap((label, index) => {
			const delta = counts[index]! - (before[index] ?? 0);
			return delta === 0 ? [] : [[label, delta]];
		}),
	);
}

function authoredAttribution(
	labels: AuthoredLabels,
	{ credited, hits }: typeof attributionSchema.infer,
): { credited: Record<string, Array<string>>; static: Record<string, number> } {
	const creditedIds = new Set(Object.values(credited).flat());
	return {
		credited: Object.fromEntries(
			Object.entries(credited).map(([name, ids]) => {
				return [name, ids.map((id) => labels.statements[id - 1]!)];
			}),
		),
		static: countsByLabel(
			labels.statements,
			hits.s.map((count, index) => (creditedIds.has(index + 1) ? 0 : count)),
		),
	};
}

function readTwin(sandbox: string, name: string): string {
	const match = fs
		.readdirSync(sandbox, { recursive: true, withFileTypes: true })
		.find((entry) => {
			return (
				entry.isFile() &&
				entry.name === name &&
				path.relative(sandbox, entry.parentPath).includes("coverage")
			);
		});
	assert(match !== undefined, `no instrumented ${name} under ${sandbox}`);
	return fs.readFileSync(path.join(match.parentPath, match.name), "utf-8");
}

function readAuthoredLabels(sandbox: string, fixture = "authored"): AuthoredLabels {
	const { authored } = authoredMapSchema.assert(
		JSON.parse(readTwin(sandbox, `${fixture}.cov-map.json`)),
	);
	const lines = fs.readFileSync(path.join(sandbox, `src/${fixture}.ts`), "utf-8").split(/\r?\n/u);
	return {
		functions: Object.values(authored.functions).map(({ name }) => name),
		statements: Object.values(authored.statements).map(({ location: { end, start } }) => {
			return lines[start.line - 1]!.slice(
				start.column,
				end.line === start.line ? end.column : undefined,
			);
		}),
	};
}

function armCountsByDecision(sandbox: string, hits: RawFile, name = "branches"): Array<string> {
	const { authored } = authoredMapSchema.assert(
		JSON.parse(readTwin(sandbox, `${name}.cov-map.json`)),
	);
	return Object.entries(authored.branches).map(([id, { construct, location }]) => {
		const counts = hits.b[Number(id) - 1] ?? [];
		return `${construct}@${String(location.start.line)} ${counts.join(",")}`;
	});
}

function section(lines: ReadonlyArray<string>, name: string): Array<string> {
	const start = lines.indexOf(`## ${name}`) + 1;
	const end = lines.findIndex((line, index) => index >= start && line.startsWith("## "));
	return lines.slice(start, end === -1 ? undefined : end);
}

function authoredDeltas(
	labels: AuthoredLabels,
	snapshots: ReadonlyArray<RawFile>,
): Array<Record<keyof AuthoredLabels, Record<string, number>>> {
	return snapshots.map((after, index) => {
		const before = snapshots[index - 1];
		return {
			functions: countsByLabel(labels.functions, after.f ?? [], before?.f),
			statements: countsByLabel(labels.statements, after.s, before?.s),
		};
	});
}

function readFileKey(twin: string): string {
	return /__cov_file_key = "([^"]+)"/u.exec(twin)![1]!;
}

function withBranchPrint(twin: string, expression: string): string {
	return `${twin}
local __b = _G.__jest_roblox_cov["${readFileKey(twin)}"].b
print(${expression})
`;
}

function runLute(
	source: string,
	{ directory, timeout }: { directory: string; timeout: number },
): Array<string> {
	const scriptPath = path.join(directory, "lute-run.luau");
	fs.writeFileSync(scriptPath, `local _G = {}; ${source}`);
	return execFileSync("lute", ["run", scriptPath], {
		encoding: "utf-8",
		timeout,
		windowsHide: true,
	})
		.trim()
		.split(/\r?\n/u)
		.map((line) => line.replaceAll(scriptPath.replaceAll("\\", "/"), "fixture"));
}

function runModule(
	module: string,
	driver: string,
	lute: { directory: string; timeout: number },
): Array<string> {
	return runLute(`local M = (function() ${module}\nend)()\n${driver}`, lute);
}

function withRawDump(twin: string, driver: string): string {
	const bucket = `_G.__jest_roblox_cov["${readFileKey(twin)}"]`;
	return `local json = require("@std/json")
local function DUMP() print("RAW " .. json.serialize(${bucket})) end
${driver}
DUMP()
`;
}

function splitRaw(lines: Array<string>): { output: Array<string>; snapshots: Array<RawFile> } {
	return {
		output: lines.filter((line) => !line.startsWith("RAW ")),
		snapshots: lines
			.filter((line) => line.startsWith("RAW "))
			.map((line) => rawFileSchema.assert(JSON.parse(line.slice(4)))),
	};
}

function branchesByLine(
	map: CoverageMap,
	counts: RawFile["b"],
): Record<number, Array<Array<number>>> {
	const byLine: Record<number, Array<Array<number>>> = {};
	for (const [id, entry] of Object.entries(map.branchMap)) {
		const { line } = entry.locations[0]!.start;
		(byLine[line] ??= []).push(counts[Number(id) - 1]!);
	}

	return byLine;
}

function statementHitsByLine(
	map: CoverageMap,
	counts: RawFile["s"],
): Record<number, Array<number>> {
	const byLine: Record<number, Array<number>> = {};
	for (const [id, entry] of Object.entries(map.statementMap)) {
		(byLine[entry.start.line] ??= []).push(counts[Number(id) - 1]!);
	}

	return byLine;
}

function statementLines(map: CoverageMap, ids: ReadonlyArray<number>): Array<number> {
	return ids.map((id) => map.statementMap[String(id)]!.start.line).toSorted((a, b) => a - b);
}

function reportEntry(report: Report, name: string): Report[string] {
	const match = Object.entries(report).find(([key]) => path.basename(key) === name);
	assert(match !== undefined, `no report entry for ${name}`);
	return match[1];
}

async function startCoverageCliAsync(
	sandbox: string,
	jestOutput: string,
): Promise<Awaited<ReturnType<typeof runCliAsync>>> {
	const server = await startFakeOpenCloudServerAsync([{ jestOutput }]);
	return runCliAsync(["--coverage", "--backend", "open-cloud", "--coverageReporters", "json"], {
		cwd: sandbox,
		env: createOpenCloudEnvironment(server.baseUrl),
		timeoutMs: RUN_TIMEOUT_MS,
	});
}

async function runCoverageCliAsync(sandbox: string, jestOutput: string): Promise<void> {
	const result = await startCoverageCliAsync(sandbox, jestOutput);
	assert(result.exitCode === 0, `stderr: ${result.stderr}\nstdout: ${result.stdout}`);
}

function issueLines({ stderr, stdout }: { stderr: string; stdout: string }): Array<string> {
	return `${stderr}\n${stdout}`
		.split(/\r?\n/u)
		.map((line) => line.trim())
		.filter((line) => /^src\/\S+\.ts:\d+:\d+ /u.test(line));
}

async function refusedCoverageAsync(sandbox: string): Promise<Array<string>> {
	const result = await startCoverageCliAsync(sandbox, buildPassingJestOutput());
	assert(result.exitCode !== 0, `stdout: ${result.stdout}`);
	return issueLines(result);
}

function attributionProgram(twin: string, tests: string): string {
	const fileKey = readFileKey(twin);
	return `local json = require("@std/json")
local PerTestCoverage = (function()
${readLuauTree("per-test-coverage.luau", new Set())}
end)()
local handler
local state = { currentTestName = "" }
local installation = { records = {} }
PerTestCoverage.install(function(registered)
	handler = registered
end, function()
	return state
end, function()
	return _G.__jest_roblox_cov
end, installation)
local M = (function() ${twin}
end)()
local function test(name, body)
	state.currentTestName = name
	handler(nil, { name = "test_start" })
	pcall(body)
	handler(nil, { name = "test_done" })
end
${tests}
local credited = {}
for _, record in installation.records do
	local file = record.delta["${fileKey}"]
	credited[record.testCaseId] = if file then file.s else {}
end
print(json.serialize({ credited = credited, hits = _G.__jest_roblox_cov["${fileKey}"] }))
`;
}

function staticStatementLines(
	map: CoverageMap,
	hits: RawFile,
	creditedIds: ReadonlyArray<number>,
): Array<number> {
	const credited = new Set(creditedIds);
	return statementLines(
		map,
		hits.s.flatMap((count, index) => {
			return count > 0 && !credited.has(index + 1) ? [index + 1] : [];
		}),
	);
}

async function instrumentThroughCliAsync(): Promise<string> {
	const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
	fs.cpSync(COVERAGE_FIXTURES_PATH, path.join(sandbox, "src"), { recursive: true });
	await runCoverageCliAsync(sandbox, buildPassingJestOutput());

	return sandbox;
}

async function reportThroughCliAsync(
	sandbox: string,
	coverage: Record<string, RawFile>,
): Promise<Report> {
	await runCoverageCliAsync(
		sandbox,
		JSON.stringify({
			runner: { coverage },
			success: true,
			value: JSON.parse(buildPassingJestOutput()),
		}),
	);

	return reportSchema.assert(readJsonSync(path.join(sandbox, "coverage/coverage-final.json")));
}

describe.skipIf(!rojoOnPath())("coverage instrumentation through the CLI", () => {
	it(
		"should write instrumented twins that lute runs with branch counts intact",
		async ({ expect, task }) => {
			expect.assertions(4);

			const sandbox = await instrumentThroughCliAsync();
			const lute = { directory: sandbox, timeout: task.timeout };
			const runs = fs.readdirSync(COVERAGE_FIXTURES_PATH).map((name) => {
				return runLute(readTwin(sandbox, name), lute);
			});

			expect(runs).toHaveLength(fs.readdirSync(COVERAGE_FIXTURES_PATH).length);
			expect(
				runLute(
					withBranchPrint(readTwin(sandbox, "and-or-short-circuit.luau"), BRANCH_COUNTS),
					lute,
				),
			).toStrictEqual(["L1,L2", "false", "true", "1,0,1,0"]);
			expect(
				runLute(
					withBranchPrint(readTwin(sandbox, "and-or-rhs-eval.luau"), BRANCH_COUNTS),
					lute,
				),
			).toStrictEqual(["L1,R1,L2,R2", "42", "99", "1,1,1,1"]);
			expect(
				runLute(
					withBranchPrint(readTwin(sandbox, "ignore-directives.luau"), KEPT_ARMS),
					lute,
				),
			).toStrictEqual(["big", "2", "1:1,2:1,0"]);
		},
		RUN_TIMEOUT_MS + 5000,
	);

	it(
		"should count logical operands and conditional arms that start and throw",
		async ({ expect, task }) => {
			expect.assertions(6);

			const sandbox = await instrumentThroughCliAsync();
			const lute = { directory: sandbox, timeout: task.timeout };
			const source = fs.readFileSync(
				path.join(COVERAGE_FIXTURES_PATH, "expression-entry.luau"),
				"utf-8",
			);
			const twin = readTwin(sandbox, "expression-entry.luau");
			const map = coverageMapSchema.assert(
				JSON.parse(readTwin(sandbox, "expression-entry.cov-map.json")),
			);

			const clean = runModule(source, EXPRESSION_CALLS, lute);
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, EXPRESSION_CALLS), lute),
			);
			const raw = snapshots.at(-1)!;
			const report = reportEntry(
				await reportThroughCliAsync(sandbox, { [readFileKey(twin)]: raw }),
				"expression-entry.luau",
			);

			expect(clean).toStrictEqual([
				"both: true false #2",
				"both: false fixture:16: boom and-right #2",
				"either: true true #2",
				"either: false fixture:16: boom or-right #2",
				"pick: false fixture:16: boom then #2",
				"nested: true nil #2",
				"nested: true false #2",
				"spread: true first #2",
				"identity: false sentinel #2",
				"halt: false fixture:48: halt #2",
				"and-left,and-left,and-right,or-left,or-left,or-right,then,a,c,a,b,c,identity",
			]);
			expect(output).toStrictEqual(clean);
			expect(branchesByLine(map, raw.b)).toStrictEqual({
				24: [[2, 1]],
				28: [[2, 1]],
				32: [[1, 0]],
				36: [
					[2, 2],
					[2, 1],
				],
				40: [[1, 1]],
				44: [[1, 1]],
			});
			expect(statementHitsByLine(map, raw.s)).toMatchObject({ 48: [1], 49: [0], 50: [0] });
			expect([Object.values(report.s), Object.values(report.b)]).toStrictEqual([
				raw.s,
				raw.b,
			]);
			expect(
				Object.values(report.branchMap).map((entry) => entry.locations),
			).toMatchSnapshot();
		},
		2 * RUN_TIMEOUT_MS + 5000,
	);

	it(
		"should count statement arms on entry and keep ignored paths at zero",
		async ({ expect, task }) => {
			expect.assertions(5);

			const sandbox = await instrumentThroughCliAsync();
			const lute = { directory: sandbox, timeout: task.timeout };
			const source = fs.readFileSync(
				path.join(COVERAGE_FIXTURES_PATH, "statement-arms.luau"),
				"utf-8",
			);
			const twin = readTwin(sandbox, "statement-arms.luau");
			const map = coverageMapSchema.assert(
				JSON.parse(readTwin(sandbox, "statement-arms.cov-map.json")),
			);

			const clean = runModule(source, `local function DUMP() end\n${STATEMENT_CALLS}`, lute);
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, STATEMENT_CALLS), lute),
			);
			const raw = snapshots.at(-1)!;
			const report = reportEntry(
				await reportThroughCliAsync(sandbox, { [readFileKey(twin)]: raw }),
				"statement-arms.luau",
			);

			expect(output).toStrictEqual(clean);
			expect(clean).toStrictEqual([
				"classify: true #1",
				"classify: true #1",
				"classify: false sentinel #2",
				"classify: true #1",
				"classify: true four #2",
				"toggle: true #1",
				"toggle: true #1",
				"guarded: true ignored #2",
				"sized: true none #2",
			]);
			expect(
				snapshots.slice(0, 5).map((snapshot) => {
					const branches = branchesByLine(map, snapshot.b);
					return {
						check: branches[7],
						classify: branches[14],
						statement: statementHitsByLine(map, snapshot.s)[14],
					};
				}),
			).toStrictEqual([
				{ check: [[0, 0]], classify: [[1, 0, 0, 0]], statement: [1] },
				{ check: [[0, 0]], classify: [[1, 1, 0, 0]], statement: [2] },
				{ check: [[1, 0]], classify: [[1, 1, 0, 0]], statement: [3] },
				{ check: [[1, 1]], classify: [[1, 1, 0, 1]], statement: [4] },
				{ check: [[1, 2]], classify: [[1, 1, 1, 1]], statement: [5] },
			]);
			expect(branchesByLine(map, raw.b)).toStrictEqual({
				7: [[1, 2]],
				14: [[1, 1, 1, 1]],
				23: [[1, 1]],
				30: [[0, 0]],
				37: [[0]],
				44: [[0, 0]],
			});
			expect([Object.values(report.s), Object.values(report.b)]).toStrictEqual([
				raw.s,
				raw.b,
			]);
		},
		2 * RUN_TIMEOUT_MS + 5000,
	);

	it(
		"should attribute entered statements per test and keep module-load statements static",
		async ({ expect, task }) => {
			expect.assertions(2);

			const sandbox = await instrumentThroughCliAsync();
			const lute = { directory: sandbox, timeout: task.timeout };
			const twin = readTwin(sandbox, "statement-arms.luau");
			const map = coverageMapSchema.assert(
				JSON.parse(readTwin(sandbox, "statement-arms.cov-map.json")),
			);

			const { credited, hits } = attributionSchema.assert(
				JSON.parse(runLute(attributionProgram(twin, STATEMENT_ARMS_TESTS), lute).at(-1)!),
			);
			const creditedLines = Object.fromEntries(
				Object.entries(credited).map(([name, ids]) => [name, statementLines(map, ids)]),
			);

			expect(creditedLines).toStrictEqual({
				"empty elseif": [14],
				"failing": [30, 31],
				"no-op": [],
			});
			expect(staticStatementLines(map, hits, Object.values(credited).flat())).toStrictEqual([
				1, 3, 4, 6, 13, 22, 29, 35, 42, 53,
			]);
		},
		RUN_TIMEOUT_MS + 5000,
	);

	it(
		"should keep a declared native file's branches beside a map and map a generated one",
		async ({ expect, task }) => {
			expect.assertions(5);

			const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeMixedBuild(sandbox);
			await runCoverageCliAsync(sandbox, buildPassingJestOutput());
			const lute = { directory: sandbox, timeout: task.timeout };
			const hits = Object.fromEntries(
				[
					["switch.luau", SWITCH_CALLS],
					["math.luau", MATH_CALLS],
				].map(([name, calls]) => {
					const twin = readTwin(sandbox, name!);
					const { output, snapshots } = splitRaw(
						runModule(twin, withRawDump(twin, calls!), lute),
					);
					return [readFileKey(twin), { output, raw: snapshots.at(-1)! }];
				}),
			);
			const report = await reportThroughCliAsync(
				sandbox,
				Object.fromEntries(Object.entries(hits).map(([key, run]) => [key, run.raw])),
			);
			const native = reportEntry(report, "switch.luau");
			fs.rmSync(path.join(sandbox, "src/math.luau"));
			fs.writeFileSync(path.join(sandbox, "src/math.luau"), MATH_LUAU);
			const restored = await reportThroughCliAsync(
				sandbox,
				Object.fromEntries(Object.entries(hits).map(([key, run]) => [key, run.raw])),
			);

			expect(restored).toStrictEqual(report);
			expect(Object.values(hits).map((run) => run.output)).toStrictEqual([
				["1\t2\t3\t4\t0"],
				["3\t7\t11"],
			]);
			expect(Object.values(native.b)).toStrictEqual([
				[1, 4],
				[1, 3],
				[1, 2],
				[1, 1],
			]);
			expect(
				Object.keys(report)
					.map((key) => path.relative(sandbox, key).replaceAll("\\", "/"))
					.toSorted(),
			).toStrictEqual(["src/math.ts", "src/switch.luau"]);
			expect(Object.values(reportEntry(report, "math.ts").s)).toContain(3);
		},
		3 * RUN_TIMEOUT_MS + 5000,
	);

	it.for(COMPILERS)(
		"should count each authored statement and function of %s output once per entry",
		{ timeout: 2 * RUN_TIMEOUT_MS + 5000 },
		async (compiler, { expect, task }) => {
			expect.assertions(6);

			const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(sandbox, compiler);
			await runCoverageCliAsync(sandbox, buildPassingJestOutput());
			const lute = { directory: sandbox, timeout: task.timeout };
			const twin = readTwin(sandbox, "authored.luau").replace(RUNTIME_LIB_REQUIRE, () => {
				return RUNTIME_LIB_STUB;
			});
			const clean = fs
				.readFileSync(path.join(AUTHORED_FIXTURES_PATH, compiler, "authored.luau"), "utf-8")
				.replace(RUNTIME_LIB_REQUIRE, () => RUNTIME_LIB_STUB);
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, AUTHORED_CALLS), lute),
			);
			const { credited, hits } = attributionSchema.assert(
				JSON.parse(runLute(attributionProgram(twin, AUTHORED_TESTS), lute).at(-1)!),
			);
			const report = await reportThroughCliAsync(sandbox, {
				[readFileKey(twin)]: snapshots.at(-1)!,
			});

			const labels = readAuthoredLabels(sandbox);

			expect(output).toStrictEqual(
				runModule(clean, `local function DUMP() end\n${AUTHORED_CALLS}`, lute),
			);
			expect(authoredDeltas(labels, snapshots)).toStrictEqual(AUTHORED_DELTAS);
			expect(
				armCountsByDecision(sandbox, snapshots.at(-1)!, "authored").filter((line) => {
					return line.includes("@2 ");
				}),
			).toStrictEqual(["LogicalExpression@2 2,1"]);
			expect(authoredAttribution(labels, { credited, hits })).toStrictEqual({
				credited: {
					nullish: ["return value ?? rhs();"],
					total: [
						"sum = 0",
						"for (const item of items) {",
						"sum += item;",
						"return sum;",
					],
				},
				static: { 'static failing = "";': 1 },
			});
			expect(
				Object.keys(report)
					.map((key) => path.relative(sandbox, key).replaceAll("\\", "/"))
					.toSorted(),
			).toStrictEqual(["src/authored.ts"]);
			expect(Object.values(reportEntry(report, "authored.ts").s)).toStrictEqual(
				snapshots.at(-1)!.s,
			);
		},
	);

	it.for(COMPILERS)(
		"should count each authored decision of %s output at the arm that runs",
		{ timeout: 2 * RUN_TIMEOUT_MS + 5000 },
		async (compiler, { expect, task }) => {
			expect.assertions(8);

			const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(sandbox, compiler, { names: ["branches"] });
			await runCoverageCliAsync(sandbox, buildPassingJestOutput());
			const lute = { directory: sandbox, timeout: task.timeout };
			const twin = readTwin(sandbox, "branches.luau");
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, BRANCH_CALLS), lute),
			);
			const clean = runModule(
				fs.readFileSync(
					path.join(AUTHORED_FIXTURES_PATH, compiler, "branches.luau"),
					"utf-8",
				),
				BRANCH_CALLS,
				lute,
			);
			const hits = snapshots.at(-1)!;
			const report = await reportThroughCliAsync(sandbox, { [readFileKey(twin)]: hits });
			const entry = reportEntry(report, "branches.ts");
			const labels = readAuthoredLabels(sandbox, "branches");

			expect(output).toStrictEqual(clean);
			expect(section(clean, "call")).toStrictEqual([
				"call 1 nil",
				"call 1 nil",
				"call ret argument",
				"call none",
				"call 1 nil",
			]);
			expect(section(clean, "stacked")).toStrictEqual([
				"call shared",
				"stacked 0",
				"call shared",
				"stacked 0",
				"call other",
				"stacked 0",
				"call other",
				"stacked 0",
			]);
			expect(section(clean, "computed")).toStrictEqual([
				"computed 1 1",
				"call ret x",
				"computed 1 2",
				"call ret x",
				"computed 1 0",
			]);
			expect(
				countsByLabel(labels.statements, hits.s)["return left() ?? middle() ?? right();"],
			).toBe(8);
			expect(armCountsByDecision(sandbox, hits)).toStrictEqual(BRANCH_ARM_COUNTS);
			expect(Object.values(entry.b)).toStrictEqual(hits.b);
			expect(Object.keys(entry.branchMap)).toHaveLength(BRANCH_ARM_COUNTS.length);
		},
	);

	it.for(COMPILERS)(
		"should drop the ignored items of %s output and keep its behaviour",
		{ timeout: 2 * RUN_TIMEOUT_MS + 5000 },
		async (compiler, { expect, task }) => {
			expect.assertions(4);

			const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(sandbox, compiler, { names: ["ignored"] });
			await runCoverageCliAsync(sandbox, buildPassingJestOutput());
			const lute = { directory: sandbox, timeout: task.timeout };
			const twin = readTwin(sandbox, "ignored.luau");
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, IGNORED_CALLS), lute),
			);
			const clean = runModule(
				fs.readFileSync(
					path.join(AUTHORED_FIXTURES_PATH, compiler, "ignored.luau"),
					"utf-8",
				),
				IGNORED_CALLS,
				lute,
			);
			const hits = snapshots.at(-1)!;

			expect(output).toStrictEqual(clean);
			expect(clean).toStrictEqual([
				"ignored 1 1",
				"call ret 5",
				"ignored 1 5",
				"call ret 6",
				"ignored 1 6",
			]);
			expect(armCountsByDecision(sandbox, hits, "ignored")).toStrictEqual([
				"IfStatement@5 1",
			]);
			expect(
				countsByLabel(readAuthoredLabels(sandbox, "ignored").statements, hits.s),
			).toStrictEqual({ "if (value > 1) {": 3, "return skipped;": 1 });
		},
	);

	it.for(COMPILERS)(
		"should count each operand of a chain %s output splits between expressions and guards",
		{ timeout: 2 * RUN_TIMEOUT_MS + 5000 },
		async (compiler, { expect, task }) => {
			expect.assertions(3);

			const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(sandbox, compiler, { names: ["mixed-chains"] });
			await runCoverageCliAsync(sandbox, buildPassingJestOutput());
			const lute = { directory: sandbox, timeout: task.timeout };
			const source = fs.readFileSync(
				path.join(AUTHORED_FIXTURES_PATH, compiler, "mixed-chains.luau"),
				"utf-8",
			);
			const twin = readTwin(sandbox, "mixed-chains.luau");
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, MIXED_CHAIN_CALLS), lute),
			);
			const clean = runModule(source, MIXED_CHAIN_CALLS, lute);

			expect(clean).toStrictEqual([
				"guardThenInline 4 false false true false",
				"inlineThenGuard 4 false false false true",
				"orInlineThenGuard 4 true true true false",
				"ifInlineThenGuard 4 0 0 0 1",
				"inlineGuardInline 4 false false true false",
				"guardInlineGuard 5 false false false true false",
				"nestedRight 3 false true false",
				"nestedFirst 4 false false true false",
				"nestedCall 4 false false false true",
				"ifGuardThenInline 4 0 0 1 0",
			]);
			expect(output).toStrictEqual(clean);
			expect(armCountsByDecision(sandbox, snapshots.at(-1)!, "mixed-chains")).toStrictEqual([
				"LogicalExpression@11 4,3,2",
				"LogicalExpression@15 4,3,2",
				"LogicalExpression@19 4,3,2",
				"IfStatement@23 1,3",
				"LogicalExpression@23 4,3,2",
				"LogicalExpression@32 4,3,3,3,2,1",
				"LogicalExpression@43 5,4,3,2",
				"LogicalExpression@51 3,2",
				"LogicalExpression@51 2,2",
				"LogicalExpression@55 4,3,2",
				"LogicalExpression@59 4,3,2",
				"LogicalExpression@59 2,1",
				"IfStatement@67 1,3",
				"LogicalExpression@67 4,3,2",
			]);
		},
	);

	it.for(COMPILERS)(
		"should count the operand that gives the result of a ?? chain %s output writes as a plain or",
		{ timeout: 2 * RUN_TIMEOUT_MS + 5000 },
		async (compiler, { expect, task }) => {
			expect.assertions(3);

			const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(sandbox, compiler, { names: ["nullish-or-chains"] });
			await runCoverageCliAsync(sandbox, buildPassingJestOutput());
			const lute = { directory: sandbox, timeout: task.timeout };
			const source = fs.readFileSync(
				path.join(AUTHORED_FIXTURES_PATH, compiler, "nullish-or-chains.luau"),
				"utf-8",
			);
			const twin = readTwin(sandbox, "nullish-or-chains.luau");
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, NULLISH_OR_CALLS), lute),
			);
			const clean = runModule(source, NULLISH_OR_CALLS, lute);

			expect(clean).toStrictEqual([
				"pair 2 1 2",
				"triple 4 1 2 3 nil",
				"ifTest 3 1 1 0",
				"assign 4 1 1 9 nil",
				"iterate 2 3 0",
				"argument 2 1 4",
				"guards 2 false true",
				"mixed 3 false nil table",
				"destructure 3 2 6 6",
				"destructureOr 2 3 7",
			]);
			expect(output).toStrictEqual(clean);
			expect(
				armCountsByDecision(sandbox, snapshots.at(-1)!, "nullish-or-chains"),
			).toStrictEqual([
				"LogicalExpression@16 1,1",
				"LogicalExpression@20 1,1,2",
				"IfStatement@24 2,1",
				"LogicalExpression@24 1,2",
				"AssignmentExpression@37 1,3",
				"LogicalExpression@37 1,2",
				"LogicalExpression@44 1,1",
				"LogicalExpression@52 1,1",
				"LogicalExpression@56 1,1",
				"LogicalExpression@60 1,1,1",
				"AssignmentPattern@69 1,2",
				"LogicalExpression@69 2,1",
				"LogicalExpression@70 2,1",
				"AssignmentPattern@74 1,1",
				"LogicalExpression@74 2,1",
			]);
		},
	);

	it(
		"should keep the reversed getter choice of fork output in the native twin and refuse it as authored",
		{ timeout: 2 * RUN_TIMEOUT_MS + 5000 },
		async ({ expect, task }) => {
			expect.assertions(4);

			const native = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(native, "roblox-ts", { names: ["getter"], origin: "native" });
			await runCoverageCliAsync(native, buildPassingJestOutput());
			const lute = { directory: native, timeout: task.timeout };
			const source = fs.readFileSync(
				path.join(AUTHORED_FIXTURES_PATH, "roblox-ts", "getter.luau"),
				"utf-8",
			);
			const clean = runModule(source, LOGICAL_GETTER_CALLS, lute);
			const generated = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(generated, "roblox-ts", { names: ["getter"] });

			expect(clean).toStrictEqual([
				"andAssign: reads 2 calls 0 writes 7",
				"orAssign: reads 2 calls 1 writes 11",
			]);
			expect(clean).not.toStrictEqual(LOGICAL_GETTER_SOURCE_EVENTS);
			expect(
				runModule(readTwin(native, "getter.luau"), LOGICAL_GETTER_CALLS, lute),
			).toStrictEqual(clean);
			await expect(refusedCoverageAsync(generated)).resolves.toStrictEqual([
				"src/getter.ts:2:14 AssignmentExpression: the emitted Luau reads the target again and stores on both paths",
				"src/getter.ts:6:14 AssignmentExpression: the emitted Luau reads the target again and stores on both paths",
			]);
		},
	);

	it(
		"should count indexed logical assignment of Sloptor output like its source",
		{ timeout: 2 * RUN_TIMEOUT_MS + 5000 },
		async ({ expect, task }) => {
			expect.assertions(4);

			const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(sandbox, "sloptor", { names: ["getter"] });
			await runCoverageCliAsync(sandbox, buildPassingJestOutput());
			const lute = { directory: sandbox, timeout: task.timeout };
			const source = fs.readFileSync(
				path.join(AUTHORED_FIXTURES_PATH, "sloptor", "getter.luau"),
				"utf-8",
			);
			const twin = readTwin(sandbox, "getter.luau");
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, LOGICAL_GETTER_CALLS), lute),
			);
			const hits = snapshots.at(-1)!;
			const report = await reportThroughCliAsync(sandbox, { [readFileKey(twin)]: hits });

			const clean = runModule(source, LOGICAL_GETTER_CALLS, lute);

			expect(clean).toStrictEqual(LOGICAL_GETTER_SOURCE_EVENTS);
			expect(output.map((line) => line.trimEnd())).toStrictEqual(clean);
			expect(armCountsByDecision(sandbox, hits, "getter")).toStrictEqual([
				"AssignmentExpression@2 0,1",
				"AssignmentExpression@6 1,0",
			]);
			expect(reportEntry(report, "getter.ts")).toMatchObject({
				b: { 0: [0, 1], 1: [1, 0] },
			});
		},
	);

	it.for(COMPILERS)(
		"should count indexed nullish assignment of %s output like its source",
		{ timeout: 2 * RUN_TIMEOUT_MS + 5000 },
		async (compiler, { expect, task }) => {
			expect.assertions(4);

			const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
			writeAuthoredBuild(sandbox, compiler, { names: ["nullish-getter"] });
			await runCoverageCliAsync(sandbox, buildPassingJestOutput());
			const lute = { directory: sandbox, timeout: task.timeout };
			const source = fs.readFileSync(
				path.join(AUTHORED_FIXTURES_PATH, compiler, "nullish-getter.luau"),
				"utf-8",
			);
			const twin = readTwin(sandbox, "nullish-getter.luau");
			const { output, snapshots } = splitRaw(
				runModule(twin, withRawDump(twin, NULLISH_GETTER_CALLS), lute),
			);
			const hits = snapshots.at(-1)!;
			const report = await reportThroughCliAsync(sandbox, { [readFileKey(twin)]: hits });

			expect(runModule(source, NULLISH_GETTER_CALLS, lute)).toStrictEqual([
				"nullishAssign: reads 1 calls 0 writes ",
				"nullishAssign: reads 1 calls 0 writes ",
				"nullishAssign: reads 1 calls 1 writes 11",
			]);
			expect(output).toStrictEqual(runModule(source, NULLISH_GETTER_CALLS, lute));
			expect(armCountsByDecision(sandbox, hits, "nullish-getter")).toStrictEqual([
				"AssignmentExpression@2 2,1",
			]);
			expect(reportEntry(report, "nullish-getter.ts")).toMatchObject({
				b: { 0: [2, 1] },
				s: { 0: 3 },
			});
		},
	);

	it(
		"should refuse only the fork's output for its middle default and member logical assignments",
		async ({ expect, task }) => {
			expect.assertions(1);

			const lute = {
				directory: createFixtureSandbox(LUAU_FIXTURE_PATH),
				timeout: task.timeout,
			};
			const outcomes = await Promise.all(
				COMPILERS.map(async (compiler) => {
					const sandbox = createFixtureSandbox(LUAU_FIXTURE_PATH);
					writeAuthoredBuild(sandbox, compiler, { names: ["rejected"] });
					const source = fs.readFileSync(
						path.join(AUTHORED_FIXTURES_PATH, compiler, "rejected.luau"),
						"utf-8",
					);
					const result = await startCoverageCliAsync(sandbox, buildPassingJestOutput());
					return {
						compiler,
						exitCode: result.exitCode,
						issues: issueLines(result),
						middle: runModule(source, MIDDLE_DEFAULT_CALLS, lute),
					};
				}),
			);

			expect(outcomes).toStrictEqual([
				{
					compiler: "sloptor",
					exitCode: 0,
					issues: [],
					middle: ["middle: 20 label calls 1"],
				},
				{
					compiler: "roblox-ts",
					exitCode: 2,
					issues: [
						"src/rejected.ts:9:8 SwitchCase: no emitted Luau comparison selects this case",
						"src/rejected.ts:10:4 ReturnStatement: no emitted Luau statement starts it",
						`src/rejected.ts:15:14 ${MEMBER_REREAD}`,
						`src/rejected.ts:16:14 ${MEMBER_REREAD}`,
						`src/rejected.ts:21:15 ${MEMBER_REREAD}`,
						`src/rejected.ts:22:15 ${MEMBER_REREAD}`,
					],
					middle: ["middle: 30 label calls 0"],
				},
			]);
		},
		2 * RUN_TIMEOUT_MS + 5000,
	);
});
