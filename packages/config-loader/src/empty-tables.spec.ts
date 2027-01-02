import { type } from "arktype";
import { describe, it } from "vitest";

import { emptyTablesToLists, emptyTablesToListsAt } from "./empty-tables.ts";

const schema = type({
	"counts?": "number[]",
	"entries?": type({ "tags?": "string[]" }).array(),
	"options?": { "tags?": "string[]" },
	"roots?": "string[]",
});

describe("empty-tables", () => {
	describe(emptyTablesToLists, () => {
		it("should make an empty table a list where the schema wants a list", ({ expect }) => {
			expect.assertions(1);

			expect(emptyTablesToLists({ options: { tags: {} }, roots: {} }, schema)).toStrictEqual({
				options: { tags: [] },
				roots: [],
			});
		});

		it("should make an empty table a list whatever the list's element type", ({ expect }) => {
			expect.assertions(1);

			expect(emptyTablesToLists({ counts: {} }, schema)).toStrictEqual({ counts: [] });
		});

		it("should leave a table with keys to the schema where the schema wants a list", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(emptyTablesToLists({ roots: { first: "src" } }, schema)).toStrictEqual({
				roots: { first: "src" },
			});
		});

		it("should keep an empty table a record where the schema wants a record", ({ expect }) => {
			expect.assertions(1);

			expect(emptyTablesToLists({ options: {} }, schema)).toStrictEqual({ options: {} });
		});

		it("should reach tables inside list elements", ({ expect }) => {
			expect.assertions(1);

			expect(emptyTablesToLists({ entries: [{ tags: {} }] }, schema)).toStrictEqual({
				entries: [{ tags: [] }],
			});
		});

		it("should leave a key the schema does not know to the schema", ({ expect }) => {
			expect.assertions(1);

			expect(emptyTablesToLists({ unknown: {} }, schema)).toStrictEqual({ unknown: {} });
		});

		it("should keep the root table a record", ({ expect }) => {
			expect.assertions(1);

			expect(emptyTablesToLists({}, type("string[]"))).toStrictEqual({});
		});
	});

	describe(emptyTablesToListsAt, () => {
		it("should read the shape at the key path the value sits at", ({ expect }) => {
			expect.assertions(2);

			expect(emptyTablesToListsAt({}, { path: ["roots"], schema })).toStrictEqual([]);
			expect(emptyTablesToListsAt({ tags: {} }, { path: ["options"], schema })).toStrictEqual(
				{
					tags: [],
				},
			);
		});
	});
});
