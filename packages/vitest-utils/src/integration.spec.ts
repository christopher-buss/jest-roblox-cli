import { describe, it } from "vitest";

import * as integration from "./integration.ts";

describe("integration entry point", () => {
	it("should expose only the temporary directory creators", ({ expect }) => {
		expect.assertions(3);

		expect(Object.keys(integration)).toStrictEqual([
			"createTemporaryDirectory",
			"createTestTemporaryDirectory",
		]);
		expect(integration.createTemporaryDirectory).toBeFunction();
		expect(integration.createTestTemporaryDirectory).toBeFunction();
	});
});
