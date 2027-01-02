import type { MethodDefinition, Node } from "@oxc-project/types";

import { parseSync } from "oxc-parser";
import { describe, it } from "vitest";

import { functionName, isFunctionType, keyName, memberStart, roleOf } from "./ts-constructs.ts";

function statementsOf(source: string): Array<Node> {
	return parseSync("source.ts", source).program.body;
}

function first(source: string): Node {
	const [node] = statementsOf(source);
	if (node === undefined) {
		throw new Error("no statement");
	}

	return node;
}

function methodsOf(source: string): Array<MethodDefinition> {
	const node = first(source);
	if (node.type !== "ClassDeclaration") {
		throw new Error("not a class");
	}

	return node.body.body.flatMap((member) => (member.type === "MethodDefinition" ? [member] : []));
}

describe("ts-constructs", () => {
	describe(roleOf, () => {
		it("should count executable statements, enums and default expressions", ({ expect }) => {
			expect.assertions(4);

			expect(roleOf(first("f();"))).toBe("statement");
			expect(roleOf(first("enum Kept { A }"))).toBe("statement");
			expect(roleOf(first("export default compute();"))).toBe("statement");
			expect(roleOf(first("export default function named() {}"))).toBe("wrapper");
		});

		it("should erase type-only and ambient declarations", ({ expect }) => {
			expect.assertions(2);

			const erased = statementsOf(
				[
					'import { x } from "./x";',
					'import y = require("./y");',
					'export * from "./y";',
					"export { x };",
					"interface Shape {}",
					"type Alias = Shape;",
					"declare const ambient: number;",
					"declare function external(): void;",
					"declare class Ambient {}",
					"const enum Folded { A }",
					"declare enum Declared { A }",
					"declare namespace Types {}",
				].join("\n"),
			);

			expect(erased).toHaveLength(12);
			expect(erased.filter((node) => roleOf(node) !== "erased")).toStrictEqual([]);
		});

		it("should wrap declarations and nest everything else", ({ expect }) => {
			expect.assertions(3);

			expect(roleOf(first("const a = 1;"))).toBe("wrapper");
			expect(roleOf(first("namespace Space {}"))).toBe("wrapper");
			expect(roleOf(first("function run() {}"))).toBe("nested");
		});
	});

	describe(isFunctionType, () => {
		it("should hold function declarations and expressions only", ({ expect }) => {
			expect.assertions(2);

			expect(isFunctionType(first("function run() {}"))).toBeTrue();
			expect(isFunctionType(first("class Box {}"))).toBeFalse();
		});
	});

	describe(keyName, () => {
		it("should name identifier and string keys but not computed or numeric ones", ({
			expect,
		}) => {
			expect.assertions(1);

			const methods = methodsOf('class Box { a() {} "b"() {} [c]() {} 1() {} }');

			expect(methods.map((method) => keyName(method))).toStrictEqual([
				"a",
				"b",
				undefined,
				undefined,
			]);
		});
	});

	describe(functionName, () => {
		it("should name a declared or named function expression only", ({ expect }) => {
			expect.assertions(3);

			expect(functionName(first("function run() {}"))).toBe("run");
			expect(functionName(first("export default function () {}"))).toBeUndefined();
			expect(functionName(first("class Box {}"))).toBeUndefined();
		});
	});

	describe(memberStart, () => {
		it("should start a member where its last decorator ends", ({ expect }) => {
			expect.assertions(2);

			const source = "class Box { @track @trace @log run() {} size() {} }";
			const [decorated, plain] = methodsOf(source);

			expect(memberStart(decorated!)).toBe(source.indexOf(" run"));
			expect(memberStart(plain!)).toBe(source.indexOf("size"));
		});
	});
});
