import { loadFixtures } from "@isentinel/dev-vitest-utils/integration";
import { loadLuauParser } from "@isentinel/luau-ast";
import type { LuauParser } from "@isentinel/luau-ast";

import { type } from "arktype";
import path from "node:path";
import { assert, describe, it } from "vitest";

const FIXTURE_DIRECTORY = path.join(import.meta.dirname, "../fixtures/trees");
const { fileSystem } = loadFixtures(FIXTURE_DIRECTORY);
const rawPayloads = type("Record<string, string>");
const treeRoots = type("Record<string, unknown>");

type Parse = (parser: LuauParser, source: string) => unknown;

function readFixture(fileName: string) {
	return JSON.parse(fileSystem.readFileSync(path.join(FIXTURE_DIRECTORY, fileName), "utf8"));
}

function parseAst(parser: LuauParser, source: string) {
	return parser.parse(source);
}

function parseCst(parser: LuauParser, source: string) {
	return parser.parseCst({ fileName: "fixture.luau", source });
}

function bySource(sources: ReadonlyArray<string>, read: (source: string) => unknown) {
	return Object.fromEntries(sources.map((source) => [source, read(source)]));
}

function replayPayloads(payloads: Readonly<Record<string, string>>, parse: Parse) {
	const live = loadLuauParser();
	const sources = Object.keys(payloads);
	return {
		frozen: bySource(sources, (source) => {
			const payload = payloads[source]!;
			const parser = loadLuauParser({
				injectCstFault: () => {},
				parseToCstJson: () => payload,
				parseToJson: () => payload,
			});
			return parse(parser, source);
		}),
		live: bySource(sources, (source) => parse(live, source)),
	};
}

describe("unit tree fixtures", () => {
	it.for([
		{ fileName: "raw-ast.json", kind: "AST", parse: parseAst },
		{ fileName: "raw-cst.json", kind: "CST", parse: parseCst },
	])(
		"should hold the raw $kind payloads the backend emits",
		({ fileName, parse }, { expect }) => {
			expect.assertions(1);

			const payloads = rawPayloads.assert(readFixture(fileName));
			const { frozen, live } = replayPayloads(payloads, parse);

			expect(frozen).toStrictEqual(live);
		},
	);

	it("should hold the AST roots the parser returns", ({ expect }) => {
		expect.assertions(1);

		const parser = loadLuauParser();

		const ast = treeRoots.assert(readFixture("ast.json"));
		const roots = bySource(Object.keys(ast), (source) => {
			const result = parser.parse(source);
			assert(result.ok, source);
			return result.root;
		});

		expect(roots).toStrictEqual(ast);
	});

	it("should hold the CST roots the parser returns", ({ expect }) => {
		expect.assertions(1);

		const parser = loadLuauParser();

		const cst = treeRoots.assert(readFixture("cst.json"));
		const roots = bySource(Object.keys(cst), (source) => {
			const result = parseCst(parser, source);
			assert(result.ok, source);
			return result.root;
		});

		expect(roots).toStrictEqual(cst);
	});
});
