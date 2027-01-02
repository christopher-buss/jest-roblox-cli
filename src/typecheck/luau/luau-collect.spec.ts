import { Buffer } from "node:buffer";
import { describe, it } from "vitest";

// cspell:ignore turbofish
import { collectLuauTestDefinitions } from "./luau-collect.ts";

const FILE = "a.spec-d.luau";

describe("luau-collect", () => {
	describe("collectLuauTestDefinitions locations", () => {
		it("should map UTF-8 byte columns to byte offsets", ({ expect }) => {
			expect.assertions(3);

			const { locations } = collectLuauTestDefinitions('a"é"\nb', FILE);

			expect(locations.get("1:3")).toBe(2);
			expect(locations.get("1:5")).toBe(4);
			expect(locations.get("2:2")).toBe(7);
		});
	});

	describe(collectLuauTestDefinitions, () => {
		it("should collect global, local, member and turbofish calls with ancestors", ({
			expect,
		}) => {
			expect.assertions(1);

			const source = [
				"--!strict",
				"local t = { it = function(_n: string, f: () -> ()) end }",
				"local function it(_n: string, f: () -> ()) end",
				'describe("suite", function()',
				'\tit("local", function() end)',
				'\tt.it("member", function() end)',
				'\tit<<number>>("turbofish", function() end)',
				"end)",
				'it("after", function() end)',
			].join("\n");

			const { definitions } = collectLuauTestDefinitions(source, FILE);

			expect(
				definitions.map(({ name, ancestorNames, type }) => {
					return { name, ancestorNames, type };
				}),
			).toStrictEqual([
				{ name: "suite", ancestorNames: [], type: "suite" },
				{ name: "local", ancestorNames: ["suite"], type: "test" },
				{ name: "member", ancestorNames: ["suite"], type: "test" },
				{ name: "turbofish", ancestorNames: ["suite"], type: "test" },
				{ name: "after", ancestorNames: [], type: "test" },
			]);
		});

		it.for([
			['it.skip("adds", function() end)', { mode: "skip", type: "test" }],
			['it.todo("adds")', { mode: "todo", type: "test" }],
			['it.only("adds", function() end)', { type: "test" }],
			['it.each({ 1 })("adds", function() end)', { type: "test" }],
			['it.each("a | b", 1, 2)("adds", function() end)', { type: "test" }],
			['jest.it.skip.each({ 1 })("adds", function() end)', { mode: "skip", type: "test" }],
			['describe.skip("adds", function() end)', { mode: "skip", type: "suite" }],
		] as const)("should collect one definition from %s", ([call, expected], { expect }) => {
			expect.assertions(1);

			const prefix = "--!strict\n";
			const { definitions } = collectLuauTestDefinitions(`${prefix}${call}`, FILE);

			expect(definitions).toStrictEqual([
				{
					name: "adds",
					ancestorNames: [],
					end: prefix.length + call.length,
					start: prefix.length,
					...expected,
				},
			]);
		});

		it("should span the call in byte offsets after non-ASCII text", ({ expect }) => {
			expect.assertions(1);

			const prefix = '--!strict\nlocal _s = "ü"\n';
			const call = 'it("x", function() end)';
			const source = `${prefix}${call}`;

			const [definition] = collectLuauTestDefinitions(source, FILE).definitions;

			expect(definition).toMatchObject({
				end: Buffer.byteLength(source),
				start: Buffer.byteLength(prefix),
			});
		});

		it("should skip calls without a string literal name or with another callee", ({
			expect,
		}) => {
			expect.assertions(1);

			const source = [
				"--!strict",
				"local name = 'n'",
				"it(name, function() end)",
				"it()",
				'print("x")',
				"local f = function() return it end",
				'f()("y")',
			].join("\n");

			const result = collectLuauTestDefinitions(source, FILE);

			expect([result.definitions, result.resolve([])]).toStrictEqual([[], []]);
		});

		it("should report a file without --!strict", ({ expect }) => {
			expect.assertions(1);

			const result = collectLuauTestDefinitions(
				'--!nonstrict\nit("x", function() end)',
				FILE,
			);

			expect(result.resolve([])).toStrictEqual([
				{
					code: "StrictMode",
					column: 0,
					filePath: FILE,
					line: 0,
					message: expect.stringContaining("--!strict"),
				},
			]);
		});

		it("should accept --!strict after other leading comments", ({ expect }) => {
			expect.assertions(1);

			const result = collectLuauTestDefinitions("-- header\n\n--!strict\nlocal _x = 1", FILE);

			expect(result.resolve([])).toStrictEqual([]);
		});

		it("should report a file of only comments without --!strict", ({ expect }) => {
			expect.assertions(1);

			expect(collectLuauTestDefinitions("-- only a comment", FILE).resolve([])).toHaveLength(
				1,
			);
		});

		it("should report a file whose only --!strict follows code", ({ expect }) => {
			expect.assertions(1);

			const result = collectLuauTestDefinitions("local _x = 1\n--!strict", FILE);

			expect(result.resolve([])).toHaveLength(1);
		});

		it("should report a file whose --!strict trails the first statement", ({ expect }) => {
			expect.assertions(1);

			const result = collectLuauTestDefinitions("local _x = 1 --!strict", FILE);

			expect(result.resolve([])).toHaveLength(1);
		});

		it("should report a file whose first mode directive is not --!strict", ({ expect }) => {
			expect.assertions(1);

			const result = collectLuauTestDefinitions("--!nocheck\n--!strict\nlocal _x = 1", FILE);

			expect(result.resolve([])).toHaveLength(1);
		});

		it("should accept --!strict after a multi-line block comment header", ({ expect }) => {
			expect.assertions(1);

			const source =
				"--[[ header\nlocal _y = 1\n]]\n--[=[ a ]]\nb ]=]\n--!strict\nlocal _x = 1";

			expect(collectLuauTestDefinitions(source, FILE).resolve([])).toStrictEqual([]);
		});

		it("should report a parse failure with the parser message", ({ expect }) => {
			expect.assertions(2);

			const result = collectLuauTestDefinitions("--!strict\nlocal x = ", FILE);

			expect(result.definitions).toStrictEqual([]);
			expect(result.resolve([])[0]).toMatchObject({
				code: "SyntaxError",
				message: expect.stringContaining("Expected"),
			});
		});

		it("should report every parse error on its own line", ({ expect }) => {
			expect.assertions(1);

			const result = collectLuauTestDefinitions("--!strict\nlocal = 1\nlocal = 2", FILE);

			expect(result.resolve([])[0]!.message.split("\n")).toHaveLength(2);
		});
	});
});
