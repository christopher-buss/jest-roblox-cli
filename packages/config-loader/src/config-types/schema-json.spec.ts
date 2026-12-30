import { describe, it } from "vitest";

import { elementsOf, isRecord, list, present, propertiesOf } from "./schema-json.ts";

describe("schema-json", () => {
	describe(present, () => {
		it("should hold a node, and nothing for an absent one", ({ expect }) => {
			expect.assertions(2);

			expect(present("string")).toStrictEqual(["string"]);
			expect(present(undefined)).toStrictEqual([]);
		});
	});

	describe(list, () => {
		it("should read a node or a list of nodes as a list", ({ expect }) => {
			expect.assertions(2);

			expect(list(["string", "number"])).toStrictEqual(["string", "number"]);
			expect(list("string")).toStrictEqual(["string"]);
		});
	});

	describe(isRecord, () => {
		it("should tell a table node from a list or a name", ({ expect }) => {
			expect.assertions(3);

			expect(isRecord({ domain: "object" })).toBe(true);
			expect(isRecord(["string"])).toBe(false);
			expect(isRecord("string")).toBe(false);
		});
	});

	describe(propertiesOf, () => {
		it("should read the required keys, then the optional ones", ({ expect }) => {
			expect.assertions(1);

			expect(
				propertiesOf({
					optional: [
						{ key: "root", value: "string" },
						"bad",
						{ key: 1, value: "string" },
					],
					required: { key: "name", value: "string" },
				}),
			).toStrictEqual([
				{ key: "name", optional: false, value: "string" },
				{ key: "root", optional: true, value: "string" },
			]);
		});
	});

	describe(elementsOf, () => {
		it("should read the element of a plain list and every part of a tuple", ({ expect }) => {
			expect.assertions(2);

			expect(elementsOf("string")).toStrictEqual(["string"]);
			expect(
				elementsOf({ optionals: ["number"], prefix: ["string"], variadic: "boolean" }),
			).toStrictEqual(["string", "number", "boolean"]);
		});
	});
});
