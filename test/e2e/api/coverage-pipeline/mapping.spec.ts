import { existsSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";

import type { RawCoverageData } from "#src/api.ts";
import { instrumentFixtureAsync, reportCoverageAsync } from "#test/helpers/e2e/coverage-run.ts";
import { buildSyntheticCoverage } from "#test/helpers/e2e/coverage-spec-synthetic.ts";
import { createRbxtsFixtureSandbox } from "#test/helpers/e2e/helpers.ts";

const RBXTS_FIXTURE = path.resolve(__dirname, "../../fixtures/rbxts-project");

async function buildCoverageResultAsync(coverage?: RawCoverageData) {
	const fixtureRoot = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
	const manifest = await instrumentFixtureAsync(fixtureRoot);
	const coverageData = coverage ?? buildSyntheticCoverage(manifest.files);
	return {
		files: await reportCoverageAsync({ coverageData, manifest, rootDirectory: fixtureRoot }),
	};
}

describe("coverage mapping pipeline (roblox-ts)", () => {
	it("should resolve source paths relative to source map location", async ({ expect }) => {
		expect.assertions(1);

		const result = await buildCoverageResultAsync();

		const hasEveryPath = Object.keys(result.files).every((filePath) => existsSync(filePath));

		expect(hasEveryPath).toBeTrue();
	});

	it("should report an instrumented file with zero hits when no test exercised it", async ({
		expect,
	}) => {
		expect.assertions(2);

		const result = await buildCoverageResultAsync({});

		const exampleCoverage = Object.entries(result.files).find(([filePath]) => {
			return filePath.endsWith("example.ts");
		});

		expect(exampleCoverage).toBeDefined();

		const [, coverage] = exampleCoverage!;
		const isEveryStatementZero = Object.values(coverage.s).every((hits) => hits === 0);

		expect(isEveryStatementZero).toBeTrue();
	});
});
