import { assert, describe, it, vi } from "vitest";

import { astTree, cstTree, rawTree } from "#test/helpers/unit/trees";
import { watchWasmInstances } from "#test/helpers/unit/wasm-instances";
import type { CstParseResult } from "./cst/materialize.ts";
import { loadLuauParser } from "./parser.ts";

const SOURCE = "local x = 1";

interface TreeOverrides {
	name?: string;
	keyword?: string;
}

function parseWithPayload(
	{ fileName, source = SOURCE }: { fileName: string; source?: string },
	payload: string,
): CstParseResult {
	return loadLuauParser({
		injectCstFault: () => {},
		parseToCstJson: () => payload,
		parseToJson: (input) => input,
	}).parseCst({ fileName, source });
}

function localStatement(overrides: TreeOverrides): string {
	const keyword = overrides.keyword ?? "[0,0,0,5]";
	const name = overrides.name ?? "[0,6,0,7]";
	return `{"type":"Root","location":[0,0,0,11],"body":{"type":"Block","location":[0,0,0,11],"body":[{"type":"Local","location":[0,0,0,11],"keyword":${keyword},"variables":[{"node":{"type":"LocalDecl","location":[0,6,0,7],"binding":1,"name":${name}}}],"equals":[0,8,0,9],"values":[{"node":{"type":"Number","location":[0,10,0,11],"token":[0,10,0,11]}}]}]}}`;
}

function parserForPayload(payload: string) {
	return loadLuauParser({
		injectCstFault: () => {},
		parseToCstJson: () => payload,
		parseToJson: () => payload,
	});
}

describe("parser", () => {
	describe("parser diagnostics", () => {
		it("should decode marked AST errors and discard empty lines", ({ expect }) => {
			expect.assertions(1);

			const parser = loadLuauParser({
				injectCstFault: () => {},
				parseToCstJson: (source) => source,
				parseToJson: () => "\u0001first parse error\n\nsecond parse error\n",
			});

			expect(parser.parse("local =")).toStrictEqual({
				errors: ["first parse error", "second parse error"],
				ok: false,
			});
		});

		it("should decode marked CST errors without treating them as tree JSON", ({ expect }) => {
			expect.assertions(1);

			const parser = loadLuauParser({
				injectCstFault: () => {},
				parseToCstJson: () => "\u0001first parse error\n\nsecond parse error\n",
				parseToJson: (source) => source,
			});

			expect(parser.parseCst({ fileName: "invalid.luau", source: "local =" })).toStrictEqual({
				errors: ["first parse error", "second parse error"],
				ok: false,
			});
		});
	});

	describe("decode of a malformed wrapper payload", () => {
		it("should fail loudly when the JSON is not a parse output", ({ expect }) => {
			expect.assertions(1);

			const parser = loadLuauParser({
				injectCstFault: () => {},
				parseToCstJson: (source) => source,
				parseToJson: (source) => source,
			});

			expect(() => parser.parse('{"unexpected": true}')).toThrow(
				"wasm wrapper returned an unrecognized JSON shape",
			);
		});

		it("should fail loudly when the JSON is not even an object", ({ expect }) => {
			expect.assertions(1);

			const parser = loadLuauParser({
				injectCstFault: () => {},
				parseToCstJson: (source) => source,
				parseToJson: (source) => source,
			});

			expect(() => parser.parse("[1, 2]")).toThrow(
				"wasm wrapper returned an unrecognized JSON shape",
			);
		});

		it("should fail loudly on an unrecognized location string", ({ expect }) => {
			expect.assertions(1);

			const parser = loadLuauParser({
				injectCstFault: () => {},
				parseToCstJson: (source) => source,
				parseToJson: (source) => source,
			});

			expect(() => parser.parse('{"location": "not a span"}')).toThrow(
				"unrecognized location string",
			);
		});
	});

	describe("gap detector", () => {
		it("should name the file, the two tokens, and the bytes when a token is skipped", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = parseWithPayload(
				{ fileName: "skipped.luau" },
				localStatement({ name: "[0,8,0,9]" }),
			);

			assert(!result.ok);

			expect(result.errors).toStrictEqual([
				'skipped.luau: bytes "x" between token "local" at 1:1 and token "=" at 1:9 are not whitespace or a comment',
			]);
		});

		it("should name the start of the file when bytes precede the first token", ({ expect }) => {
			expect.assertions(1);

			const result = parseWithPayload(
				{ fileName: "first.luau" },
				localStatement({ keyword: "[0,2,0,5]" }),
			);

			assert(!result.ok);

			expect(result.errors).toStrictEqual([
				'first.luau: bytes "lo" between the start of the file and token "cal" at 1:3 are not whitespace or a comment',
			]);
		});

		it("should treat an unterminated block comment as offending bytes", ({ expect }) => {
			expect.assertions(1);

			const source = `${SOURCE} --[[ open`;
			const result = parseWithPayload({ fileName: "open.luau", source }, localStatement({}));

			assert(!result.ok);

			expect(result.errors).toStrictEqual([
				'open.luau: bytes "--[[ open" between token "1" at 1:11 and token "" at 1:22 are not whitespace or a comment',
			]);
		});

		it("should report a token that overlaps the previous one", ({ expect }) => {
			expect.assertions(1);

			const result = parseWithPayload(
				{ fileName: "overlap.luau" },
				localStatement({ name: "[0,4,0,7]" }),
			);

			assert(!result.ok);

			expect(result.errors).toStrictEqual([
				'overlap.luau: token "l x" at 1:5 overlaps token "local" at 1:1',
			]);
		});
	});

	describe("decode of a malformed CST payload", () => {
		it("should surface a serializer defect as an error result", ({ expect }) => {
			expect.assertions(1);

			const result = parseWithPayload(
				{ fileName: "defect.luau" },
				"\u0002cst writer: close without a matching open",
			);

			expect(result).toStrictEqual({
				errors: ["defect.luau: cst writer: close without a matching open"],
				ok: false,
			});
		});

		it("should fail loudly when the JSON is not a tree", ({ expect }) => {
			expect.assertions(1);

			expect(() => parseWithPayload({ fileName: "shape.luau" }, '{"type":"Nope"}')).toThrow(
				"wasm wrapper returned an unrecognized CST shape",
			);
		});
	});

	describe("cST location payload", () => {
		it("should reject a location with a nonnumeric coordinate", ({ expect }) => {
			expect.assertions(1);

			const parser = loadLuauParser({
				injectCstFault: () => {},
				parseToCstJson: () => {
					return localStatement({}).replace(
						'"location":[0,0,0,11]',
						'"location":[0,"bad",0,11]',
					);
				},
				parseToJson: (source) => source,
			});

			expect(() => parser.parseCst({ fileName: "invalid.luau", source: SOURCE })).toThrow(
				"wasm wrapper returned an invalid CST location",
			);
		});
	});

	describe("normalized parser output", () => {
		it.for(["local x = 1", "return t.field"])(
			"should normalize all spans in %s",
			(source, { expect }) => {
				expect.assertions(1);

				const result = parserForPayload(rawTree(source, "ast")).parse(source);

				expect(result).toStrictEqual({
					comments: [],
					ok: true,
					root: astTree(source),
				});
			},
		);

		it.for([
			"null",
			"0",
			'"text"',
			"{}",
			'{"root":null,"commentLocations":[]}',
			'{"root":[],"commentLocations":[]}',
			'{"root":{},"commentLocations":[]}',
			'{"root":{"type":"AstStatBlock"},"commentLocations":null}',
		])("should reject an invalid parse result %s", (payload, { expect }) => {
			expect.assertions(1);

			expect(() => parserForPayload(payload).parse("source")).toThrow(
				"unrecognized JSON shape",
			);
		});

		it("should normalize suffix locations and decode overflowing numbers to signed infinities", ({
			expect,
		}) => {
			expect.assertions(1);

			const payload =
				'{"root":{"type":"AstStatBlock","location":"2,3 - 4,5","body":[],"indexLocation":"5,6 - 7,8","values":[1e999,-1e999,0]},"commentLocations":[]}';

			expect(parserForPayload(payload).parse("source")).toMatchObject({
				ok: true,
				root: {
					indexLocation: { beginColumn: 7, beginLine: 6, endColumn: 9, endLine: 8 },
					location: { beginColumn: 4, beginLine: 3, endColumn: 6, endLine: 5 },
					values: [Infinity, -Infinity, 0],
				},
			});
		});

		it("should keep a declared global's kind and move its annotation to luauType", ({
			expect,
		}) => {
			expect.assertions(1);

			const payload =
				'{"root":{"type":"AstStatBlock","location":"0,0 - 0,1","body":[{"type":"AstStatDeclareGlobal","location":"0,0 - 0,1","name":"x","type":{"type":"AstTypeReference","location":"0,0 - 0,1"}}]},"commentLocations":[]}';

			expect(parserForPayload(payload).parse("source")).toHaveProperty("root.body.0", {
				name: "x",
				location: { beginColumn: 1, beginLine: 1, endColumn: 2, endLine: 1 },
				luauType: {
					location: { beginColumn: 1, beginLine: 1, endColumn: 2, endLine: 1 },
					type: "AstTypeReference",
				},
				type: "AstStatDeclareGlobal",
			});
		});

		it("should give a table indexer its kind", ({ expect }) => {
			expect.assertions(1);

			const payload =
				'{"root":{"type":"AstStatBlock","location":"0,0 - 0,1","body":[{"type":"AstStatTypeAlias","location":"0,0 - 0,1","value":{"type":"AstTypeTable","location":"0,0 - 0,1","props":[],"indexer":{"location":"0,0 - 0,1","indexType":null,"resultType":null}}}]},"commentLocations":[]}';

			expect(parserForPayload(payload).parse("source")).toMatchObject({
				root: { body: [{ value: { indexer: { type: "AstTableIndexer" } } }] },
			});
		});

		it("should prefix a serializer defect with its filename", ({ expect }) => {
			expect.assertions(1);

			expect(
				parserForPayload("\u0002broken writer").parseCst({
					fileName: "fault.luau",
					source: "",
				}),
			).toStrictEqual({
				errors: ["fault.luau: broken writer"],
				ok: false,
			});
		});

		it("should materialize valid CST output", ({ expect }) => {
			expect.assertions(1);

			const source = "return 1\n";

			expect(
				parserForPayload(rawTree(source, "cst")).parseCst({
					fileName: "test.luau",
					source,
				}),
			).toStrictEqual({ ok: true, root: cstTree(source) });
		});

		it("should expose constructed expressions and statements through the parser", ({
			expect,
		}) => {
			expect.assertions(2);

			const parser = parserForPayload(rawTree("return 1\n", "cst"));

			expect(parser.constructExpression("1\n")).toMatchObject({
				token: { text: "1" },
				type: "Number",
			});
			expect(parser.constructStatements("return 1\n")).toMatchObject({
				body: [{ type: "Return" }],
				type: "Block",
			});
		});

		it("should share the default parser and keep supplied backends independent", ({
			expect,
		}) => {
			expect.assertions(2);

			expect(loadLuauParser()).toBe(loadLuauParser());
			expect(loadLuauParser()).not.toBe(parserForPayload(""));
		});
	});

	describe("the shared parser instance", () => {
		it("should parse on a new wasm instance after a wasm call throws", async ({ expect }) => {
			expect.assertions(4);

			vi.resetModules();
			const { fault, instantiate } = watchWasmInstances("parse_to_json");
			const { loadLuauParser: loadShared } = await import("./parser.ts");
			const parser = loadShared();

			expect(parser.parse("return 1")).toMatchObject({ ok: true });

			fault.mockThrowOnce(new RangeError("Maximum call stack size exceeded"));

			expect(() => parser.parse("return 2")).toThrow("Maximum call stack size exceeded");
			expect(JSON.stringify(loadShared().parse("return 3"))).toContain('"value":3');
			expect(instantiate).toHaveBeenCalledTimes(2);
		});

		it("should keep the wasm instance after a syntax error", async ({ expect }) => {
			expect.assertions(3);

			vi.resetModules();
			const { instantiate } = watchWasmInstances("parse_to_json");
			const { loadLuauParser: loadShared } = await import("./parser.ts");
			const parser = loadShared();

			expect(parser.parse("local =")).toMatchObject({ ok: false });
			expect(loadShared().parse("return 1")).toMatchObject({ ok: true });
			expect(instantiate).toHaveBeenCalledOnce();
		});
	});
});
