import { describe, it } from "vitest";

import { AuthoredCoverageError } from "./authored-coverage-error.ts";

describe(AuthoredCoverageError, () => {
	it("should name each item by source position and construct", ({ expect }) => {
		expect.assertions(3);

		const issues = [
			{
				column: 8,
				construct: "VariableDeclarator",
				line: 2,
				path: "src/erased.ts",
				reason: "no emitted Luau statement starts it",
			},
		];
		const error = new AuthoredCoverageError(issues);

		expect(error.message).toBe(
			"Authored coverage cannot count 1 item(s):\n  src/erased.ts:2:8 VariableDeclarator: no emitted Luau statement starts it",
		);
		expect(error.name).toBe("AuthoredCoverageError");
		expect(error.issues).toBe(issues);
	});

	it("should put each item on its own line", ({ expect }) => {
		expect.assertions(1);

		const issue = { column: 0, construct: "IfStatement", line: 1, path: "a.ts", reason: "r" };
		const error = new AuthoredCoverageError([issue, { ...issue, line: 2 }]);

		expect(error.message).toBe(
			"Authored coverage cannot count 2 item(s):\n  a.ts:1:0 IfStatement: r\n  a.ts:2:0 IfStatement: r",
		);
	});
});
