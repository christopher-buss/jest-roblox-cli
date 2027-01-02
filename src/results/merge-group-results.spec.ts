import { describe, it } from "vitest";

import { makeExecuteResult } from "#test/helpers/unit/spec-results.ts";
import { mergeFileGroupResults } from "./merge-group-results.ts";

describe(mergeFileGroupResults, () => {
	it("should combine attribution from both groups", ({ expect }) => {
		expect.assertions(1);

		const result = mergeFileGroupResults([
			makeExecuteResult({
				attribution: {
					coveringTestIds: { "source.luau": { "1": ["first"] } },
					staticStatementIds: { "source.luau": ["2", "3"] },
					tests: [],
				},
			}),
			makeExecuteResult({
				attribution: {
					coveringTestIds: { "source.luau": { "1": ["second"], "2": ["second"] } },
					staticStatementIds: {},
					tests: [],
				},
			}),
		]);

		expect(result.attribution).toStrictEqual({
			coveringTestIds: { "source.luau": { "1": ["first", "second"], "2": ["second"] } },
			staticStatementIds: { "source.luau": ["2", "3"] },
			tests: [],
		});
	});

	it("should keep the Game Output of every group in order", ({ expect }) => {
		expect.assertions(1);

		const first = { message: "first group", messageType: 0, timestamp: 0 };
		const second = { message: "second group", messageType: 0, timestamp: 0 };
		const result = mergeFileGroupResults([
			makeExecuteResult({ gameOutput: JSON.stringify([first]) }),
			makeExecuteResult({ gameOutput: JSON.stringify([second]) }),
		]);

		expect(result.gameOutput).toBe(JSON.stringify([first, second]));
	});
});
