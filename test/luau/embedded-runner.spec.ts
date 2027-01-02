import { describe, it } from "vitest";

import {
	fillPlaceholders,
	readHarness,
	spawnHarness,
	stubbedModules,
} from "#test/helpers/luau/lute-harness.ts";
import { readLuauTree } from "#test/helpers/workspace/luau-source.ts";

const HARNESS = readHarness("embedded-runner");
const STUBBED = stubbedModules(HARNESS);

describe("embedded workspace runner under lute", () => {
	it("should pass the embedded-runner harness assertions", ({ expect }) => {
		expect.assertions(1);

		const script = fillPlaceholders(HARNESS, {
			__BAIL_MODULE__: readLuauTree("staging/bail.luau", STUBBED),
			__CAPTURE_MODULE__: readLuauTree("game-output-capture.luau", STUBBED),
			__INFINITE_YIELD_MODULE__: readLuauTree("infinite-yield.luau", STUBBED),
			__INTERCEPT_WRITEABLE_MODULE__: readLuauTree("intercept-writeable.luau", STUBBED),
			__LAST_SEEN_MODULE__: readLuauTree("last-seen.luau", STUBBED),
			__MODULE__: readLuauTree("staging/embedded-runner.luau", STUBBED),
			__PROCESS_CAPTURE_MODULE__: readLuauTree("process-capture.luau", STUBBED),
			__RESULT_BUDGET_MODULE__: readLuauTree("staging/result-budget.luau", STUBBED),
			__RUN_ONCE_MODULE__: readLuauTree("run-once.luau", STUBBED),
			__RUNNER_RESULT_MODULE__: readLuauTree("runner-result.luau", STUBBED),
		});

		expect(spawnHarness("embedded-runner-", script)).toContain("ALL OK");
	});
});
