import { fromAny } from "@total-typescript/shoehorn";

import { describe, it } from "vitest";

import { type CoverageNode, ignoreEntryPoint, parseHelperFolders } from "./coverage.ts";

const IGNORED = "ignore-this-and-nested-nodes" as const;
const IMPORT_META = { meta: { name: "import", type: "Identifier" }, type: "MetaProperty" };
const MAIN = { name: "main", type: "Identifier" };

describe("coverage", () => {
	describe(ignoreEntryPoint, () => {
		it.for([
			{
				case: "an import.meta.main block",
				ignored: true,
				test: {
					computed: false,
					object: IMPORT_META,
					property: MAIN,
					type: "MemberExpression",
				},
			},
			{
				case: "an import.meta.main block after the SSR transform",
				ignored: true,
				test: {
					computed: false,
					object: { name: "__vite_ssr_import_meta__", type: "Identifier" },
					property: MAIN,
					type: "MemberExpression",
				},
			},
			{
				case: "another import.meta property",
				ignored: false,
				test: {
					computed: false,
					object: IMPORT_META,
					property: { name: "env", type: "Identifier" },
					type: "MemberExpression",
				},
			},
			{
				case: "a computed main property",
				ignored: false,
				test: {
					computed: true,
					object: IMPORT_META,
					property: MAIN,
					type: "MemberExpression",
				},
			},
			{
				case: "a private main property",
				ignored: false,
				test: {
					computed: false,
					object: IMPORT_META,
					property: { name: "main", type: "PrivateIdentifier" },
					type: "MemberExpression",
				},
			},
			{
				case: "another object's main",
				ignored: false,
				test: {
					computed: false,
					object: { name: "module", type: "Identifier" },
					property: MAIN,
					type: "MemberExpression",
				},
			},
			{
				case: "a new.target member",
				ignored: false,
				test: {
					computed: false,
					object: { meta: { name: "new", type: "Identifier" }, type: "MetaProperty" },
					property: MAIN,
					type: "MemberExpression",
				},
			},
			{ case: "a condition that is not a member", ignored: false, test: MAIN },
		])("should decide whether to ignore $case", ({ ignored, test }, { expect }) => {
			expect.assertions(1);

			const node = fromAny<CoverageNode, unknown>({ test, type: "IfStatement" });

			expect(ignoreEntryPoint(node) === IGNORED).toBe(ignored);
		});

		it("should keep a statement that is not an if", ({ expect }) => {
			expect.assertions(1);

			const node = fromAny<CoverageNode, unknown>({ type: "ExpressionStatement" });

			expect(ignoreEntryPoint(node)).toBeFalse();
		});
	});

	describe(parseHelperFolders, () => {
		it.for([
			{ name: "no exports", expected: [], manifest: {} },
			{
				name: "string and conditional exports",
				expected: ["test/helpers/integration", "test/helpers/unit"],
				manifest: {
					exports: {
						".": "./src/index.ts",
						"./direct": "./test/helpers/setup.ts",
						"./testing/integration": {
							default: "./test/helpers/integration/index.ts",
							source: "./test/helpers/integration/index.ts",
						},
						"./testing/integration-types": {
							types: "./test/helpers/integration/index.d.ts",
						},
						"./testing/unit": "./test/helpers/unit/index.ts",
						"./testing/unit-fake": "./test/helpers/unit/fake.ts",
					},
				},
			},
		])("should list the helper folders of $name", ({ expected, manifest }, { expect }) => {
			expect.assertions(1);

			expect(parseHelperFolders(JSON.stringify(manifest), "package.json")).toStrictEqual(
				expected,
			);
		});

		it("should name the source of a manifest whose exports it cannot read", ({ expect }) => {
			expect.assertions(1);

			expect(() => parseHelperFolders('{ "exports": [1] }', "pkg/package.json")).toThrow(
				/^Invalid manifest pkg\/package\.json: /,
			);
		});
	});
});
