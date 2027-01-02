import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { isAgent } from "std-env";
import { describe, it } from "vitest";

import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import type { Config } from "../config-types.ts";
import { defaultLuauRoots, mergerDefaults } from "./merger-functions.ts";

const TERMINAL_DEFAULT = isAgent ? "agent" : "default";

describe("merger-functions", () => {
	describe(mergerDefaults, () => {
		it("should put each test merger default under test and root ones at the top", ({
			expect,
		}) => {
			expect.assertions(1);

			const defaults = createResolvedConfig();

			expect(mergerDefaults()).toMatchObject({
				formatters: [TERMINAL_DEFAULT],
				luauRoots: [],
				test: {
					coverageThreshold: {},
					snapshotFormat: {},
					testMatch: defaults.testMatch,
					testPathIgnorePatterns: defaults.testPathIgnorePatterns,
				},
			});
		});

		it("should hand out a copy of each list default", ({ expect }) => {
			expect.assertions(1);

			const first = mergerDefaults();
			const second = mergerDefaults();

			expect(first["test"]).not.toBe(second["test"]);
		});

		it("should take the luauRoots default it is given", ({ expect }) => {
			expect.assertions(1);

			expect(mergerDefaults(["out"])).toHaveProperty("luauRoots", ["out"]);
		});
	});

	describe(defaultLuauRoots, () => {
		it("should give the roots the tsconfig outDir names", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			expect(
				defaultLuauRoots(
					{},
					{
						fileSystem,
						tsconfigReader: () => {
							return {
								config: { compilerOptions: { outDir: "out" } },
								path: "tsconfig.json",
							};
						},
					},
				),
			).toStrictEqual(["out"]);
		});

		it.for<Pick<Config, "rojoProject">>([{ rojoProject: "test.project.json" }, {}])(
			"should resolve Rojo project %j in the configured root and honor test ignores",
			(rojoConfig, { expect }) => {
				expect.assertions(1);

				const rootDirectory = path.resolve("/repo/pkg");
				const { fileSystem } = createMemoryFileSystem({
					[path.join(rootDirectory, "code/init.luau")]: "return {}",
					[path.join(rootDirectory, "ignored/init.luau")]: "return {}",
					[path.join(rootDirectory, "test.project.json")]: JSON.stringify({
						name: "pkg",
						tree: {
							$className: "DataModel",
							ReplicatedStorage: {
								Code: { $path: "code" },
								Ignored: { $path: "ignored" },
							},
						},
					}),
				});

				expect(
					defaultLuauRoots(
						{ ...rojoConfig, test: { coveragePathIgnorePatterns: ["ignored"] } },
						{ fileSystem, rootDirectory },
					),
				).toStrictEqual(["code"]);
			},
		);
	});
});
