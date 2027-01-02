import { describe, it } from "vitest";

import { makePollContext } from "./poll-context.ts";

describe(makePollContext, () => {
	it("should describe a processing task on place version 7 by default", ({ expect }) => {
		expect.assertions(1);

		expect(makePollContext()).toStrictEqual({
			bootProven: false,
			hasDefaultBudget: true,
			placeVersion: 7,
			pollBudgetMs: 46_000,
			recoveryPollBudgetMs: 46_000,
			ref: {
				placeId: "2",
				sessionId: "session",
				taskId: "task",
				universeId: "1",
				versionId: "7",
			},
			submittedState: "PROCESSING",
			timeoutSeconds: 1,
		});
	});

	it("should let an override replace a default", ({ expect }) => {
		expect.assertions(2);

		const context = makePollContext({ bootProven: true });

		expect(context.bootProven).toBe(true);
		expect(context.placeVersion).toBe(7);
	});
});
