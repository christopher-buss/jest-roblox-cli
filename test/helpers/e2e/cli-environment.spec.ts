import { describe, it } from "vitest";

import { inheritedEnvironment } from "./cli-environment.ts";

describe(inheritedEnvironment, () => {
	it("should give the CLI the budget lease that the test run holds", ({ expect }) => {
		expect.assertions(1);

		const budget = {
			MACHINE_BUDGET: "on",
			MACHINE_BUDGET_DIR: "/budget",
			MACHINE_BUDGET_OWNER: "owner-session",
			MACHINE_BUDGET_RUN: "/worktree",
		};

		expect(inheritedEnvironment({ ...budget, UNLISTED: "1" })).toStrictEqual(budget);
	});
});
