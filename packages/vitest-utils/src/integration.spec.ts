import { describe, it } from "vitest";

import * as integration from "./integration.ts";

describe("integration entry point", () => {
	it("should expose the integration helpers", ({ expect }) => {
		expect.assertions(5);

		expect(Object.keys(integration)).toStrictEqual([
			"loadFixtures",
			"isProcessRunning",
			"createTemporaryDirectory",
			"createTestTemporaryDirectory",
		]);
		expect(integration.loadFixtures).toBeFunction();
		expect(integration.isProcessRunning).toBeFunction();
		expect(integration.createTemporaryDirectory).toBeFunction();
		expect(integration.createTestTemporaryDirectory).toBeFunction();
	});
});
