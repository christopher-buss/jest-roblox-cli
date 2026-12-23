import type { Point } from "../lib/point";

describe("point", () => {
	it("should accept a number", () => {
		const point: Point = { x: 1 };
		void point;
	});

	it("should reject a string", () => {
		const point: Point = { x: "bad" };
		void point;
	});
});
