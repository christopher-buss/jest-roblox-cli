import { loadFixtures } from "@isentinel/dev-vitest-utils/integration";

import path from "node:path";
import { describe, it } from "vitest";

import { BASE_JOINING_KEYS, OPTION_ROWS } from "#src/config/options/options.ts";
import REFERENCE from "../../skills/jest-roblox-cli/references/configuration.md?raw";

const CONFIG_DIRECTORY = path.resolve(__dirname, "..", "..", "src", "config");

const CONFIG_TYPES = loadFixtures(CONFIG_DIRECTORY).fileSystem.readFileSync(
	path.join(CONFIG_DIRECTORY, "config-types.ts"),
	"utf8",
);

const JOINS_BASE = "Joins the default list";

const BASE_JOINING_DOC = "Joins the default list. Use a function to remove a default item.";

function section(heading: string): string {
	const start = REFERENCE.indexOf(`${heading}\n`);
	const end = REFERENCE.indexOf("\n## ", start + heading.length);
	return REFERENCE.slice(start, end === -1 ? undefined : end);
}

function firstCells(markdown: string): Array<string> {
	return Array.from(markdown.matchAll(/^\| `([^`]+)`/gm), ([, cell]) => cell!);
}

function documented(names: Iterable<string>): Array<string> {
	const unique = new Set(names);
	return [...unique].toSorted();
}

function rowsMarkedJoining(markdown: string): Array<string> {
	return markdown
		.matchAll(/^\| `(?<key>[^`]+)` +\|(?<purpose>[^|\n]*)\|/gmu)
		.filter((match) => match.groups!["purpose"]!.includes(JOINS_BASE))
		.map((match) => match.groups!["key"]!)
		.toArray();
}

function keysDocumentedAsJoining(source: string): Array<string> {
	return source
		.matchAll(/\/\*\*(?<doc>[\s\S]*?)\*\/\s*(?<key>\w+)\?:/gu)
		.filter((match) => match.groups!["doc"]!.includes(BASE_JOINING_DOC))
		.map((match) => match.groups!["key"]!)
		.toArray();
}

function beforeFirstDot(cell: string): string {
	const dot = cell.indexOf(".");
	return dot === -1 ? cell : cell.slice(0, dot);
}

describe("configuration-reference", () => {
	describe("configuration reference tables", () => {
		it("should list every root config key", ({ expect }) => {
			expect.assertions(1);

			const listed = firstCells(section("## Root Fields")).map(beforeFirstDot);

			expect(documented(listed)).toStrictEqual(
				documented(
					OPTION_ROWS.filter((row) => row.location === "root").map(({ key }) => key),
				),
			);
		});

		it("should list every test config key", ({ expect }) => {
			expect.assertions(1);

			const listed = [
				...firstCells(section("## Test Fields")),
				...firstCells(section("## Coverage Fields")),
			];

			expect(documented(listed)).toStrictEqual(
				documented(
					OPTION_ROWS.filter(({ location }) => {
						return ["project", "test-global", "test-shared"].includes(location);
					}).map(({ key }) => key),
				),
			);
		});

		it("should mark exactly the keys that join the default list", ({ expect }) => {
			expect.assertions(1);

			expect(rowsMarkedJoining(REFERENCE).toSorted()).toStrictEqual(
				BASE_JOINING_KEYS.toSorted(),
			);
		});
	});

	describe("config type docs", () => {
		it("should tell each key that joins the default list so", ({ expect }) => {
			expect.assertions(2);

			expect(BASE_JOINING_KEYS).not.toHaveLength(0);
			expect(keysDocumentedAsJoining(CONFIG_TYPES).toSorted()).toStrictEqual(
				BASE_JOINING_KEYS.toSorted(),
			);
		});
	});
});
