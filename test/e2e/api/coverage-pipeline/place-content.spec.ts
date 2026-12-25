import * as fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";

import { instrumentFixtureAsync } from "#test/helpers/e2e/coverage-run.ts";
import { createFixtureSandbox } from "#test/helpers/e2e/helpers.ts";
import { childNames, descend, readSourcemap } from "#test/helpers/e2e/sourcemap.ts";

const LUAU_FIXTURE = path.resolve(__dirname, "../../fixtures/luau-project");

describe("coverage place content", () => {
	it("should hold the user's JSON modules and no coverage map", async ({ expect }) => {
		expect.assertions(2);

		const sandbox = createFixtureSandbox(LUAU_FIXTURE);
		for (const name of ["cov-map", "limits.cov-map", "limits.cov-map-data"]) {
			fs.writeFileSync(path.join(sandbox, `src/${name}.json`), "{}");
		}

		const { files } = await instrumentFixtureAsync(sandbox);
		const root = readSourcemap(
			path.join(sandbox, ".jest-roblox/place/synthesized.project.json"),
		);

		expect(childNames(descend(root, "ReplicatedStorage", "src")!).toSorted()).toStrictEqual([
			"cov-map",
			"example",
			"example.spec",
			"jest.config",
			"limits.cov-map",
			"limits.cov-map-data",
		]);
		expect(
			Object.values(files).map((file) => {
				return fs.existsSync(path.resolve(sandbox, file.coverageMapPath));
			}),
		).toStrictEqual([true]);
	});
});
