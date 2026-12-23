import { describe, it } from "vitest";

import * as integration from "./integration.ts";

describe("integration entry point", () => {
	it("should expose the integration helpers", ({ expect }) => {
		expect.assertions(6);

		expect(Object.keys(integration)).toStrictEqual([
			"isolatedGitEnvironment",
			"loadFixtures",
			"isProcessRunning",
			"createTemporaryDirectory",
			"createTestTemporaryDirectory",
		]);
		expect(integration.isolatedGitEnvironment).toBeFunction();
		expect(integration.loadFixtures).toBeFunction();
		expect(integration.isProcessRunning).toBeFunction();
		expect(integration.createTemporaryDirectory).toBeFunction();
		expect(integration.createTestTemporaryDirectory).toBeFunction();
	});
});
