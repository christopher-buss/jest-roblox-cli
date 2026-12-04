import { describe, it } from "vitest";

import * as unit from "./index.ts";

describe("unit testing entry point", () => {
	it("should expose the fake-task refusal format and its sentinel", ({ expect }) => {
		expect.assertions(1);

		expect(Object.keys(unit).toSorted()).toStrictEqual([
			"PLACE_MISMATCH",
			"formatPlaceMismatch",
		]);
	});
});
