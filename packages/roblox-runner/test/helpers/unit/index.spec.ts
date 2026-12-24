import { describe, it } from "vitest";

import * as unit from "./index.ts";

describe("unit testing entry point", () => {
	it("should expose the fake-task refusal format, its sentinel and the quota helpers", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(Object.keys(unit).toSorted()).toStrictEqual([
			"PLACE_MISMATCH",
			"QuotaSkipReporter",
			"formatPlaceMismatch",
			"liveQuotaLockout",
			"quotaRefusalNote",
			"readQuotaLockout",
			"recordQuotaLockout",
			"skipOnQuotaAsync",
			"skipWhileQuotaLocked",
		]);
	});
});
