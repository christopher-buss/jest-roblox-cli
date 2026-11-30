import { describe, it } from "vitest";

import type { PlaceCoveringSet } from "./place-content-id.ts";
import { computePlaceContentId } from "./place-content-id.ts";

const DIGEST = "22edc4ff38c8bb8dea2e58278b6a2e3c508f17ecc641fe0eb48be400cbace3a5";

function covering(): PlaceCoveringSet {
	return {
		files: {
			"out/a.luau": { sourceHash: "aa" },
			"out/b.luau": { sourceHash: "bb" },
		},
		nonInstrumentedFiles: { "out/a.spec.luau": { sourceHash: "cc" } },
	};
}

describe(computePlaceContentId, () => {
	it("should digest the covering set to a stable literal", ({ expect }) => {
		expect.assertions(1);

		expect(computePlaceContentId(covering())).toBe(DIGEST);
	});

	it("should not depend on the order the records were recorded in", ({ expect }) => {
		expect.assertions(1);

		// eslint-disable-next-line perfectionist/sort-objects -- unsorted keys exercise order-independent content IDs
		const files = { "out/b.luau": { sourceHash: "bb" }, "out/a.luau": { sourceHash: "aa" } };

		expect(computePlaceContentId({ ...covering(), files })).toBe(DIGEST);
	});

	it("should move when only an unprobed file moves", ({ expect }) => {
		expect.assertions(1);

		const set = covering();
		set.nonInstrumentedFiles["out/a.spec.luau"] = { sourceHash: "edited" };

		expect(computePlaceContentId(set)).not.toBe(DIGEST);
	});
});
