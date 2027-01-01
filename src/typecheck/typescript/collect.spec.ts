import { describe, it } from "vitest";

import { collectTestDefinitions } from "./collect.ts";

describe(collectTestDefinitions, () => {
	it("should ignore indirect calls returned by another function", ({ expect }) => {
		expect.assertions(1);

		const definitions = collectTestDefinitions('makeTest()("indirect", () => {});');

		expect(definitions).toStrictEqual([]);
	});

	it.for([
		['it.each([1, 2])("adds", () => {});', "test"],
		['it.for([1, 2])("adds", () => {});', "test"],
		['it.each`a | b`("adds", () => {});', "test"],
		['it.only.each([1, 2])("adds", () => {});', "test"],
		['test.skipIf(true)("adds", () => {});', "test"],
		['test.runIf(true)("adds", () => {});', "test"],
		['it.concurrent.only("adds", () => {});', "test"],
		['describe.each([1, 2])("adds", () => {});', "suite"],
	] as const)("should collect one definition from %s", ([source, type], { expect }) => {
		expect.assertions(1);

		expect(collectTestDefinitions(source)).toStrictEqual([
			{ name: "adds", ancestorNames: [], end: source.length - 1, start: 0, type },
		]);
	});

	it.for([
		"test.extend({ user: 1 });",
		"test.override({ user: 1 });",
		"test.scoped({ user: 1 });",
		"it.each([1, 2]);",
	])("should collect nothing from %s", (source, { expect }) => {
		expect.assertions(1);

		expect(collectTestDefinitions(source)).toBeEmpty();
	});

	it.for([
		['it("adds", () => {});', undefined],
		['it.only("adds", () => {});', undefined],
		['it.skip("adds", () => {});', "skip"],
		['it.todo("adds");', "todo"],
		['it.concurrent.skip("adds", () => {});', "skip"],
		['it.skip.each([1, 2])("adds", () => {});', "skip"],
		['test.skipIf(true)("adds", () => {});', undefined],
	] as const)("should read the mode of %s", ([source, mode], { expect }) => {
		expect.assertions(1);

		expect(collectTestDefinitions(source)[0]!.mode).toBe(mode);
	});

	it("should normalize carriage returns in a template literal name", ({ expect }) => {
		expect.assertions(1);

		expect(collectTestDefinitions("it(`first\r\nsecond`, () => {});")[0]!.name).toBe(
			"first\nsecond",
		);
	});

	it("should name a test with a non-string literal by its source text", ({ expect }) => {
		expect.assertions(1);

		expect(collectTestDefinitions("it(42, () => {});")[0]!.name).toBe("42");
	});

	it("should only credit suites as ancestors of nested calls", ({ expect }) => {
		expect.assertions(1);

		const definitions = collectTestDefinitions(
			'describe("suite", () => { it("outer", () => { it("inner", () => {}); }); });',
		);

		expect(definitions.map(({ ancestorNames }) => ancestorNames)).toStrictEqual([
			[],
			["suite"],
			["suite"],
		]);
	});

	it("should collect a single it block", ({ expect }) => {
		expect.assertions(2);

		const source = 'it("should work", () => {});';
		const definitions = collectTestDefinitions(source);

		expect(definitions).toHaveLength(1);
		expect(definitions[0]).toStrictEqual({
			name: "should work",
			ancestorNames: [],
			end: 27,
			start: 0,
			type: "test",
		});
	});

	it("should collect test as alias for it", ({ expect }) => {
		expect.assertions(2);

		const source = 'test("should work", () => {});';
		const definitions = collectTestDefinitions(source);

		expect(definitions).toHaveLength(1);
		expect(definitions[0]!.type).toBe("test");
	});

	it("should collect describe wrapping it with correct ancestors", ({ expect }) => {
		expect.assertions(3);

		const source = 'describe("math", () => { it("should add", () => {}); });';
		const definitions = collectTestDefinitions(source);

		expect(definitions).toHaveLength(2);
		expect(definitions[0]!.type).toBe("suite");
		expect(definitions[1]).toStrictEqual(
			expect.objectContaining({
				name: "should add",
				ancestorNames: ["math"],
				type: "test",
			}),
		);
	});

	it("should handle nested describe blocks", ({ expect }) => {
		expect.assertions(2);

		const source = `
describe("outer", () => {
	describe("inner", () => {
		it("should work", () => {});
	});
});`;
		const definitions = collectTestDefinitions(source);
		const testDefinition = definitions.find((item) => item.type === "test");

		expect(testDefinition).toBeDefined();
		expect(testDefinition!.ancestorNames).toStrictEqual(["outer", "inner"]);
	});

	it("should return empty array for file with no test blocks", ({ expect }) => {
		expect.assertions(1);

		const source = "const x: number = 1; function foo() { return x; }";
		const definitions = collectTestDefinitions(source);

		expect(definitions).toBeEmpty();
	});

	it("should handle TypeScript syntax without errors", ({ expect }) => {
		expect.assertions(1);

		const source = `
import { expectTypeOf } from "@rbxts/jest-utils";
describe("types", () => {
	it("should accept generics", () => {
		expectTypeOf<Vector3["Add"]>().returns.toEqualTypeOf<Vector3>();
	});
});`;
		const definitions = collectTestDefinitions(source);

		expect(definitions).toHaveLength(2);
	});

	it("should collect it.skip and describe.skip", ({ expect }) => {
		expect.assertions(2);

		const source = 'describe.skip("skipped", () => { it.skip("also skipped", () => {}); });';
		const definitions = collectTestDefinitions(source);

		expect(definitions).toHaveLength(2);
		expect(definitions.every((item) => item.name !== "")).toBeTrue();
	});

	it("should handle template literal test names", ({ expect }) => {
		expect.assertions(1);

		const source = "it(`should handle template`, () => {});";
		const definitions = collectTestDefinitions(source);

		expect(definitions[0]!.name).toBe("should handle template");
	});

	it("should pop suite stack when sibling suites are sequential", ({ expect }) => {
		expect.assertions(2);

		const source = `
describe("first", () => { it("should a", () => {}); });
describe("second", () => { it("should b", () => {}); });`;
		const definitions = collectTestDefinitions(source);
		const tests = definitions.filter((item) => item.type === "test");

		expect(tests[0]!.ancestorNames).toStrictEqual(["first"]);
		expect(tests[1]!.ancestorNames).toStrictEqual(["second"]);
	});

	it("should handle template literal with interpolation", ({ expect }) => {
		expect.assertions(1);

		// oxlint-disable-next-line no-template-curly-in-string -- testing template literal parsing
		const source = "const x = 'y'; it(`should handle ${x}`, () => {});";
		const definitions = collectTestDefinitions(source);

		// oxlint-disable-next-line no-template-curly-in-string -- expected source text
		expect(definitions[0]!.name).toBe("should handle ${x}");
	});

	it("should preserve an empty string literal name", ({ expect }) => {
		expect.assertions(1);

		expect(collectTestDefinitions('it("", () => {});')[0]!.name).toBe("");
	});

	it("should handle variable reference as test name", ({ expect }) => {
		expect.assertions(1);

		const source = 'const name = "test"; it(name, () => {});';
		const definitions = collectTestDefinitions(source);

		expect(definitions[0]!.name).toBe("name");
	});

	it("should ignore test call with no arguments", ({ expect }) => {
		expect.assertions(1);

		const source = "it();";
		const definitions = collectTestDefinitions(source);

		expect(definitions).toBeEmpty();
	});

	it("should ignore member expression on non-test object", ({ expect }) => {
		expect.assertions(1);

		const source = 'foo.bar("hello", () => {});';
		const definitions = collectTestDefinitions(source);

		expect(definitions).toBeEmpty();
	});

	it("should ignore non-test function calls", ({ expect }) => {
		expect.assertions(1);

		const source = 'console.log("hello"); foo(); it("should work", () => {});';
		const definitions = collectTestDefinitions(source);

		expect(definitions).toHaveLength(1);
	});

	it("should ignore calls with computed callee", ({ expect }) => {
		expect.assertions(1);

		const source = 'const fns = [it]; fns[0]("should work", () => {});';
		const definitions = collectTestDefinitions(source);

		expect(definitions).toBeEmpty();
	});

	it("should handle multiple sibling test blocks", ({ expect }) => {
		expect.assertions(3);

		const source = `
describe("suite", () => {
	it("should first", () => {});
	it("should second", () => {});
});`;
		const definitions = collectTestDefinitions(source);
		const tests = definitions.filter((item) => item.type === "test");

		expect(tests).toHaveLength(2);
		expect(tests[0]!.ancestorNames).toStrictEqual(["suite"]);
		expect(tests[1]!.ancestorNames).toStrictEqual(["suite"]);
	});

	it("should not treat a top-level test as an ancestor suite", ({ expect }) => {
		expect.assertions(1);

		const definitions = collectTestDefinitions('it("first", () => {});it("second", () => {});');

		expect(
			definitions.map(({ name, ancestorNames, type }) => {
				return { name, ancestorNames, type };
			}),
		).toStrictEqual([
			{ name: "first", ancestorNames: [], type: "test" },
			{ name: "second", ancestorNames: [], type: "test" },
		]);
	});

	it("should preserve expression source for non-literal names", ({ expect }) => {
		expect.assertions(1);

		const definitions = collectTestDefinitions("it(names[current + 1], () => {});");

		expect(definitions[0]!.name).toBe("names[current + 1]");
	});

	it("should recognize suite and test modifiers but ignore computed members", ({ expect }) => {
		expect.assertions(1);

		const definitions = collectTestDefinitions(
			'describe.only("suite", () => { test.todo("pending"); }); test["skip"]("ignored", () => {});',
		);

		expect(
			definitions.map(({ name, ancestorNames, type }) => {
				return { name, ancestorNames, type };
			}),
		).toStrictEqual([
			{ name: "suite", ancestorNames: [], type: "suite" },
			{ name: "pending", ancestorNames: ["suite"], type: "test" },
		]);
	});
});
