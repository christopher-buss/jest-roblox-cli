import { describe, it } from "vitest";

import { buildSourceMap, type SourceMapSegment } from "#test/helpers/source-map.ts";
import { createSourceLookup } from "./source-lookup.ts";

function segment(
	generated: [line: number, column: number],
	original: [line: number, column: number],
): SourceMapSegment {
	return {
		generatedColumn: generated[1],
		generatedLine: generated[0],
		sourceColumn: original[1],
		sourceLine: original[0],
	};
}

function lookup(
	{ luauSource, source }: { luauSource: string; source: string },
	segments: Array<SourceMapSegment>,
) {
	const sourceMap = buildSourceMap({ file: "out.luau", segments, source: "in.ts" });
	return createSourceLookup({ luauSource, source, sourceMap });
}

function range(line: number, [from, until]: [from: number, until: number]) {
	return { from: { column: from, line }, until: { column: until, line } };
}

describe(createSourceLookup, () => {
	it("should resolve a Luau range to the authored statement its segment maps into", ({
		expect,
	}) => {
		expect.assertions(2);

		const found = lookup({ luauSource: "f()\ng()\n", source: "f();\ng();\n" }, [
			segment([2, 0], [2, 0]),
		]);
		const { node } = found.targetAt(range(2, [1, 4]));

		expect(node!.construct).toBe("ExpressionStatement");
		expect(node!.id).toBe(2);
	});

	it("should use the segment that covers the range start and those inside the range", ({
		expect,
	}) => {
		expect.assertions(2);

		const source = "f();\ng();\nh();\n";
		const found = lookup({ luauSource: "f() g()\n", source }, [
			segment([1, 0], [1, 0]),
			segment([1, 4], [2, 0]),
			segment([1, 7], [3, 0]),
		]);

		expect(found.targetAt(range(1, [5, 8])).node!.id).toBe(2);
		expect(found.targetAt(range(1, [1, 4])).node!.id).toBe(1);
	});

	it("should find nothing on a line with no mapped segment", ({ expect }) => {
		expect.assertions(1);

		expect(
			lookup({ luauSource: "f()\n", source: "f();\n" }, []).targetAt(range(1, [1, 4])),
		).toStrictEqual({
			declarations: undefined,
			node: undefined,
		});
	});

	it("should give the declaration of several declarators when a segment maps into it", ({
		expect,
	}) => {
		expect.assertions(2);

		const found = lookup(
			{ luauSource: "local a, b = f(), g()\n", source: "const a = f(), b = g();\n" },
			[segment([1, 0], [1, 0])],
		);
		const target = found.targetAt(range(1, [1, 22]));

		expect(target.node).toBeUndefined();
		expect(target.declarations!.children.map((child) => child.name)).toStrictEqual(["a", "b"]);
	});

	it("should stop a range before the segment that starts at its end column", ({ expect }) => {
		expect.assertions(2);

		const found = lookup(
			{
				luauSource: "local a, b = f(), g() h()\n",
				source: "const a = f(), b = g();\nh();\n",
			},
			[segment([1, 0], [1, 0]), segment([1, 21], [2, 0])],
		);
		const target = found.targetAt(range(1, [1, 22]));

		expect(target.node).toBeUndefined();
		expect(target.declarations!.construct).toBe("VariableDeclaration");
	});

	it("should find the authored function whose head a segment maps into", ({ expect }) => {
		expect.assertions(2);

		const source = "function run() {\n\tf();\n}\n";
		const found = lookup({ luauSource: "local function run()\n\tf()\nend\n", source }, [
			segment([1, 0], [1, 0]),
			segment([2, 1], [2, 1]),
		]);

		expect(found.functionAt(range(1, [1, 21]))!.name).toBe("run");
		expect(found.functionAt(range(2, [2, 5]))).toBeUndefined();
	});

	it("should hold the plan of the source", ({ expect }) => {
		expect.assertions(1);

		expect(lookup({ luauSource: "f()\n", source: "f();\n" }, []).plan.statements).toHaveLength(
			1,
		);
	});
});
