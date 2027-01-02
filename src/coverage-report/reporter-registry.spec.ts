import istanbulCoverage from "istanbul-lib-coverage";
import * as path from "node:path";
import { describe, it } from "vitest";

import { createMemoryReportEnvironment } from "#test/helpers/unit/memory-report-context.ts";
import type { CoverageReporter } from "../config/config-types.ts";
import { createReporter } from "./reporter-registry.ts";

const REPORTER_NAMES = {
	"clover": true,
	"cobertura": true,
	"html": true,
	"html-spa": true,
	"json": true,
	"json-summary": true,
	"lcov": true,
	"lcovonly": true,
	"none": true,
	"teamcity": true,
	"text": true,
	"text-lcov": true,
	"text-summary": true,
} satisfies Record<CoverageReporter, true>;

const ALL_REPORTERS = Object.keys(REPORTER_NAMES).filter((name): name is CoverageReporter => {
	return name in REPORTER_NAMES;
});

describe("reporter-registry", () => {
	describe(createReporter, () => {
		it("should cover every reporter a config may name", ({ expect }) => {
			expect.assertions(1);

			expect(ALL_REPORTERS).toHaveLength(13);
		});

		it.for(ALL_REPORTERS)("should construct the %s reporter", (name, { expect }) => {
			expect.assertions(1);

			expect(createReporter(name, {})).toBeDefined();
		});
	});

	describe("report execution", () => {
		it.for<[CoverageReporter, string]>([
			["html", "."],
			["html-spa", "."],
			["lcov", "lcov-report"],
		])("should write the %s report with its assets", ([name, subdirectory], { expect }) => {
			expect.assertions(1);

			const { createContext, directory, fileSystem } = createMemoryReportEnvironment();

			createReporter(name, {}).execute(
				createContext({
					coverageMap: istanbulCoverage.createCoverageMap({}),
					dir: directory,
				}),
			);

			expect(
				fileSystem.existsSync(path.join(directory, subdirectory, "base.css")),
			).toBeTrue();
		});
	});
});
