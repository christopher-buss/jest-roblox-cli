import { describe, it } from "vitest";

import type { PlanNode } from "./plan-node.ts";
import { innermostAt, isInHead, sourcePositions } from "./plan-node.ts";

function planNode(
	fields: Partial<PlanNode> & Pick<PlanNode, "end" | "kind" | "start">,
	children: Array<PlanNode> = [],
): PlanNode {
	return {
		id: undefined,
		name: undefined,
		alternate: undefined,
		bodyStart: fields.end,
		children,
		construct: fields.kind,
		hasPrologue: false,
		headStart: fields.start,
		ignored: false,
		isStatic: false,
		parent: undefined,
		...fields,
	};
}

describe("plan-node", () => {
	describe(innermostAt, () => {
		it("should find the deepest node holding an offset and the root outside every node", ({
			expect,
		}) => {
			expect.assertions(4);

			const inner = planNode({ end: 8, kind: "statement", start: 4 });
			const outer = planNode({ end: 10, kind: "function", start: 2 }, [inner]);
			const root = planNode({ end: 20, kind: "wrapper", start: 0 }, [outer]);

			expect(innermostAt(root, 5)).toBe(inner);
			expect(innermostAt(root, 8)).toBe(outer);
			expect(innermostAt(root, 9)).toBe(outer);
			expect(innermostAt(root, 15)).toBe(root);
		});
	});

	describe(isInHead, () => {
		it("should hold the name and parameters of a function but not its body", ({ expect }) => {
			expect.assertions(4);

			const func = planNode({
				bodyStart: 6,
				end: 10,
				headStart: 2,
				kind: "function",
				start: 0,
			});

			expect(isInHead(func, 1)).toBeFalse();
			expect(isInHead(func, 3)).toBeTrue();
			expect(isInHead(func, 6)).toBeFalse();
			expect(isInHead(planNode({ end: 10, kind: "statement", start: 0 }), 3)).toBeFalse();
		});
	});

	describe(sourcePositions, () => {
		it("should convert between offsets and 1-based lines with 0-based UTF-16 columns", ({
			expect,
		}) => {
			expect.assertions(4);

			const positions = sourcePositions("ab\n😀cd\n");

			expect(positions.positionOf(0)).toStrictEqual({ column: 0, line: 1 });
			expect(positions.positionOf(5)).toStrictEqual({ column: 2, line: 2 });
			expect(positions.offsetOf({ column: 2, line: 2 })).toBe(5);
			expect(positions.offsetOf({ column: 0, line: 9 })).toBeUndefined();
		});
	});
});
