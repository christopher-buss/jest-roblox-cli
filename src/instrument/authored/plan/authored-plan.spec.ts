import { describe, it } from "vitest";

import { planAuthoredItems } from "./authored-plan.ts";
import type { AuthoredPlan, PlanNode } from "./plan-node.ts";

function lines(...source: Array<string>): string {
	return `${source.join("\n")}\n`;
}

function describeItems(plan: AuthoredPlan, items: ReadonlyArray<PlanNode>): Array<string> {
	return items.map((node) => {
		const { column, line } = plan.positionOf(node.start);
		return `${String(node.id)} ${node.construct} ${String(line)}:${String(column)}`;
	});
}

function functionNames(plan: AuthoredPlan): Array<string | undefined> {
	return plan.functions.map((node) => node.name);
}

describe("authored-plan", () => {
	describe(planAuthoredItems, () => {
		it("should count each initialized declarator and each executable statement in source order", ({
			expect,
		}) => {
			expect.assertions(1);

			const plan = planAuthoredItems(
				lines(
					"let unset: number;",
					"const a = f(), b = g() ?? 1;",
					"if (a > b) {",
					"\tprint(a);",
					"}",
					"for (let i = 0; i < 3; i++) {",
					"\tcontinue;",
					"}",
					"export default compute();",
				),
			);

			expect(describeItems(plan, plan.statements)).toStrictEqual([
				"1 VariableDeclarator 2:6",
				"2 VariableDeclarator 2:15",
				"3 IfStatement 3:0",
				"4 ExpressionStatement 4:1",
				"5 ForStatement 6:0",
				"6 ContinueStatement 7:1",
				"7 ExportDefaultDeclaration 9:0",
			]);
		});

		it("should leave declarations that emit nothing out of the plan", ({ expect }) => {
			expect.assertions(2);

			const plan = planAuthoredItems(
				lines(
					'import { x } from "./x";',
					'export * from "./y";',
					"export { x };",
					"interface Shape {}",
					"type Alias = Shape;",
					"declare const ambient: number;",
					"declare function external(): void;",
					"const enum Folded { A }",
					"declare namespace Types {}",
					"function overload(): void;",
					"function overload() {}",
					"enum Kept { A }",
				),
			);

			expect(describeItems(plan, plan.statements)).toStrictEqual([
				"1 TSEnumDeclaration 12:0",
			]);
			expect(functionNames(plan)).toStrictEqual(["overload"]);
		});

		it("should count field initializers and authored constructors but no synthetic one", ({
			expect,
		}) => {
			expect.assertions(3);

			const plan = planAuthoredItems(
				lines(
					"class Shape {",
					"\tstatic made = 0; size = 1;",
					"\tdeclare label: string;",
					"\tunset?: number;",
					"\tconstructor() {}",
					"\tarea() { return this.size; }",
					"\tstatic create() { return new Shape(); }",
					"\tabstract?(): void;",
					"\tonClick = () => {};",
					"}",
					"class Plain {}",
				),
			);

			expect(describeItems(plan, plan.statements)).toStrictEqual([
				"1 PropertyDefinition 2:1",
				"2 PropertyDefinition 2:18",
				"3 ReturnStatement 6:10",
				"4 ReturnStatement 7:19",
				"5 PropertyDefinition 9:1",
			]);
			expect(plan.statements.map((node) => node.isStatic)).toStrictEqual([
				true,
				false,
				false,
				false,
				false,
			]);
			expect(functionNames(plan)).toStrictEqual(["constructor", "area", "create", "onClick"]);
		});

		it("should name functions from their declaration, member, property or binding", ({
			expect,
		}) => {
			expect.assertions(1);

			const plan = planAuthoredItems(
				lines(
					"export function named() {}",
					"const bound = () => 1;",
					"const object = { method() {}, property: function () {}, arrow: () => 2 };",
					"items.map((item) => item);",
					"const expression = function inner() {};",
				),
			);

			expect(functionNames(plan)).toStrictEqual([
				"named",
				"bound",
				"method",
				"property",
				"arrow",
				undefined,
				"inner",
			]);
		});

		it("should start a function head at its export or member keyword and end it at the body", ({
			expect,
		}) => {
			expect.assertions(3);

			const source = lines("export function named(a: number) {", "\treturn a;", "}");
			const plan = planAuthoredItems(source);
			const [named] = plan.functions;

			expect(named!.headStart).toBe(0);
			expect(named!.bodyStart).toBe(source.indexOf("{"));
			expect(source.slice(named!.headStart, named!.bodyStart)).toBe(
				"export function named(a: number) ",
			);
		});

		it("should give a prologue only to functions that destructure or default a parameter", ({
			expect,
		}) => {
			expect.assertions(1);

			const plan = planAuthoredItems(
				lines(
					"function a(x, y) {}",
					"function b({ x }) {}",
					"function c(x = 1) {}",
					"f();",
				),
			);

			expect(
				[...plan.functions, ...plan.statements].map((node) => node.hasPrologue),
			).toStrictEqual([false, true, true, false]);
		});

		it("should start other function heads at the function itself", ({ expect }) => {
			expect.assertions(1);

			const source = lines(
				"export default () => 1;",
				"namespace Space {",
				"\tfunction inner() {}",
				"}",
			);
			const plan = planAuthoredItems(source);

			expect(
				plan.functions.map((node) => source.slice(node.headStart, node.bodyStart)),
			).toStrictEqual(["() => ", "function inner() "]);
		});

		it("should drop items a cov ignore directive covers, with everything inside them", ({
			expect,
		}) => {
			expect.assertions(2);

			const plan = planAuthoredItems(
				lines(
					"// cov ignore next",
					"function skipped() {",
					"\tprint(1);",
					"}",
					"if (a) {",
					"\tprint(2);",
					"} else {",
					"\tprint(3);",
					"}",
					"/* cov ignore if */",
					"if (b) {",
					"\tprint(4);",
					"} else {",
					"\tprint(5);",
					"}",
					"// cov ignore else",
					"if (c) {",
					"\tprint(6);",
					"} else if (d) {",
					"\tprint(7);",
					"} else {",
					"\tprint(8);",
					"}",
					"// cov ignore else",
					"if (e) print(9);",
					"// cov ignore something",
					"print(10);",
				),
			);

			expect(describeItems(plan, plan.statements)).toStrictEqual([
				"1 IfStatement 5:0",
				"2 ExpressionStatement 6:1",
				"3 ExpressionStatement 8:1",
				"4 IfStatement 11:0",
				"5 ExpressionStatement 14:1",
				"6 IfStatement 17:0",
				"7 ExpressionStatement 18:1",
				"8 IfStatement 19:7",
				"9 ExpressionStatement 20:1",
				"10 IfStatement 25:0",
				"11 ExpressionStatement 25:7",
				"12 ExpressionStatement 27:0",
			]);
			expect(plan.functions).toStrictEqual([]);
		});

		it("should skip comments between a directive and its target and ignore a stray directive", ({
			expect,
		}) => {
			expect.assertions(1);

			const plan = planAuthoredItems(
				lines(
					"// cov ignore next",
					"/* note */ print(1);",
					"// cov ignore if",
					"print(2);",
					"print(3);",
					"// cov ignore next",
				),
			);

			expect(describeItems(plan, plan.statements)).toStrictEqual([
				"1 ExpressionStatement 4:0",
				"2 ExpressionStatement 5:0",
			]);
		});

		it("should walk a superclass and static block and name quoted members", ({ expect }) => {
			expect.assertions(2);

			const plan = planAuthoredItems(
				lines(
					"declare class Ambient { size: number; }",
					"class Child extends mixin(() => Base) {",
					'\t"quoted"() {}',
					"\t[key]() {}",
					"\t1() {}",
					"\t@track",
					"\tdecorated() {}",
					"\t[name: string]: unknown;",
					"\tstatic {",
					"\t\tprint(1);",
					"\t}",
					"}",
					"const data = { value: compute(), nested: { deep: () => 1 } };",
				),
			);

			expect(describeItems(plan, plan.statements)).toStrictEqual([
				"1 ExpressionStatement 10:2",
				"2 VariableDeclarator 13:6",
			]);
			expect(functionNames(plan)).toStrictEqual([
				undefined,
				"quoted",
				undefined,
				undefined,
				"decorated",
				"deep",
			]);
		});

		it("should root the plan in a Program node that holds only emitting declarations", ({
			expect,
		}) => {
			expect.assertions(2);

			const plan = planAuthoredItems(lines("declare class Ambient {}", "class Kept {}"));

			expect(plan.root.construct).toBe("Program");
			expect(plan.root.children.map((node) => node.name)).toStrictEqual(["Kept"]);
		});

		it("should count the functions and declarators a for statement holds", ({ expect }) => {
			expect.assertions(2);

			const plan = planAuthoredItems(
				lines("for (let i = make(() => 0); i < 3; i++) {}", "for (;;) var x = f();"),
			);

			expect(describeItems(plan, plan.statements)).toStrictEqual([
				"1 ForStatement 1:0",
				"2 ForStatement 2:0",
				"3 VariableDeclarator 2:13",
			]);
			expect(plan.functions).toHaveLength(1);
		});

		it("should count the functions in a computed key and a property value", ({ expect }) => {
			expect.assertions(1);

			const plan = planAuthoredItems(
				lines("const o = {", "	[key(() => 1)]() {},", "	value: wrap(() => 2),", "};"),
			);

			expect(plan.functions).toHaveLength(3);
		});

		it("should count the functions a field initializer holds and name class expression members", ({
			expect,
		}) => {
			expect.assertions(1);

			const plan = planAuthoredItems(
				lines(
					"class Box {",
					"\thandler = wrap(() => 1);",
					"}",
					"const Made = class { run() {} };",
				),
			);

			expect(functionNames(plan)).toStrictEqual([undefined, "run"]);
		});

		it("should wrap a static block and no other class member", ({ expect }) => {
			expect.assertions(1);

			const plan = planAuthoredItems(
				lines(
					"class C {",
					"	[key: string]: unknown;",
					"	static {",
					"		f();",
					"	}",
					"}",
				),
			);
			const [owner] = plan.root.children;

			expect(owner!.children.map((node) => node.construct)).toStrictEqual(["StaticBlock"]);
		});

		it("should link an if statement to the if statement of its else", ({ expect }) => {
			expect.assertions(2);

			const plan = planAuthoredItems(
				lines("if (a) {", "\tif (b) print(1);", "} else if (c) {", "\tprint(2);", "}"),
			);
			const [outer, consequentIf, , alternateIf] = plan.statements;

			expect(outer!.alternate).toBe(alternateIf);
			expect(consequentIf!.alternate).toBeUndefined();
		});
	});

	describe("plan positions", () => {
		it("should convert between offsets and 1-based lines with 0-based UTF-16 columns", ({
			expect,
		}) => {
			expect.assertions(4);

			const source = lines('const s = "é😀";', "print(s);");
			const plan = planAuthoredItems(source);
			const [, call] = plan.statements;

			expect(plan.positionOf(call!.start)).toStrictEqual({ column: 0, line: 2 });
			expect(plan.offsetOf({ column: 0, line: 2 })).toBe(call!.start);
			expect(plan.positionOf(source.indexOf(";"))).toStrictEqual({ column: 15, line: 1 });
			expect(plan.offsetOf({ column: 0, line: 99 })).toBeUndefined();
		});
	});
});
