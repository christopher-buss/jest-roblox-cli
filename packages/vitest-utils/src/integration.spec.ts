import { describe, it } from "vitest";

import * as integration from "./integration.ts";

describe("integration entry point", () => {
	it("should expose the temporary directory creators and the fixture loader", ({ expect }) => {
		expect.assertions(4);

		expect(Object.keys(integration)).toStrictEqual([
			"loadFixtures",
			"createTemporaryDirectory",
			"createTestTemporaryDirectory",
		]);
		expect(integration.loadFixtures).toBeFunction();
		expect(integration.createTemporaryDirectory).toBeFunction();
		expect(integration.createTestTemporaryDirectory).toBeFunction();
	});
});
