import { describe, it } from "vitest";

import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import { pickCoverageSettings } from "./coverage-settings.ts";

describe(pickCoverageSettings, () => {
	it("should carry the resolved values, defaults included", ({ expect }) => {
		expect.assertions(1);

		const coverageOwnership = { complete: true, files: [] };
		const config = createResolvedConfig({
			collectCoverageFrom: ["src/**"],
			coverageCache: false,
			coverageOwnership,
			rootDir: "/repo/pkg",
		});

		expect(pickCoverageSettings(config)).toStrictEqual({
			collectCoverageFrom: ["src/**"],
			coverageCache: false,
			coverageCopyIgnorePatterns: config.coverageCopyIgnorePatterns,
			coverageOwnership: { complete: true, files: [] },
			coveragePathIgnorePatterns: config.coveragePathIgnorePatterns,
			rootDir: "/repo/pkg",
		});
	});
});
