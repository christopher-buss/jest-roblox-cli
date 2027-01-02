import { type } from "arktype";
import { assert, it as baseIt, describe } from "vitest";

import { loadCallerSourceMaps, warmUp } from "#test/helpers/unit/warm-up.ts";
import type { Config } from "../config-types.ts";
import {
	assertNoLegacyKeys,
	configSchema,
	projectConfigFileSchema,
	projectConfigLayerSchema,
	validateConfig,
} from "./config-validation.ts";

function schemaAcceptsBackend(backend: string): boolean {
	return !(configSchema({ backend }) instanceof type.errors);
}

const it = baseIt.extend(
	"warm",
	{ auto: true, scope: "file" },
	warmUp(() => {
		loadCallerSourceMaps();
		configSchema({
			backend: "studio",
			coverageCache: false,
			port: 4000,
			projects: [{ test: { displayName: "a", include: ["**/*.spec.ts"] } }],
			test: { collectCoverage: true, coverageDirectory: "my-cov", projectTimeout: 1 },
			timeout: 60_000,
		});
		schemaAcceptsBackend("backends");
	}),
);

describe("config-validation", () => {
	describe(configSchema, () => {
		describe("valid configs", () => {
			it("should accept an empty config", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept a config with only jest-roblox keys", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					backend: "studio",
					coverageCache: false,
					port: 4000,
					test: {
						collectCoverage: true,
						coverageDirectory: "my-cov",
					},
					timeout: 60_000,
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept projectTimeout at test: and per-project", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: [
							{ test: { displayName: "slow", include: ["src"], projectTimeout: 0 } },
						],
						projectTimeout: 30_000,
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept all valid backend values", ({ expect }) => {
				expect.assertions(1);

				expect(["auto", "open-cloud", "studio", "studio-cli"]).toSatisfyAll(
					schemaAcceptsBackend,
				);
			});

			it("should accept a studioPath string", ({ expect }) => {
				expect.assertions(1);

				expect(
					configSchema({ studioPath: "C:/Studio/RobloxStudioBeta.exe" }),
				).not.toBeInstanceOf(type.errors);
			});

			it("should accept a pluginsDirectory string", ({ expect }) => {
				expect.assertions(1);

				expect(
					configSchema({ pluginsDirectory: "/Users/dev/Library/Roblox/Plugins" }),
				).not.toBeInstanceOf(type.errors);
			});

			it("should accept valid jest passthrough keys under test:", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						automock: true,
						clearMocks: false,
						silent: true,
						testMatch: ["**/*.spec.ts"],
						verbose: false,
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept valid projects as string array", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: ["src/client", "src/server"],
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept valid inline project entries", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: [
							{
								test: {
									displayName: "client",
									include: ["src/client/**/*.spec.ts"],
								},
							},
						],
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept mixed project entries", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: [
							"src/shared",
							{
								test: {
									displayName: "server",
									include: ["src/server"],
								},
							},
						],
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept valid coverageThreshold", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						coverageThreshold: {
							branches: 80,
							functions: 90,
							lines: 95,
							statements: 95,
						},
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept valid snapshotFormat", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						snapshotFormat: {
							indent: 4,
							min: true,
							printBasicPrototype: false,
						},
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept formatter as string array", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					formatters: ["default", "github-actions"],
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept formatter as tuple with options", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					formatters: ["default", ["github-actions", { displayAnnotations: true }]],
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept displayName as object in inline project", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: [
							{
								test: {
									displayName: { name: "client", color: "cyan" },
									include: ["src/client"],
								},
							},
						],
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept root field in inline project", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: [
							{
								test: {
									displayName: "client",
									include: ["src/**/*.spec.ts"],
									root: "packages/core",
								},
							},
						],
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept outDir field in inline project", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: [
							{
								test: {
									displayName: "core",
									include: ["src/**/*.spec.ts"],
									outDir: "out-test/src",
								},
							},
						],
					},
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept testRegex as string", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { testRegex: ".*\\.spec\\.ts$" } });

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept testRegex as string array", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: { testRegex: [".*\\.spec\\.ts$", ".*\\.test\\.ts$"] },
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept bail as boolean", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { bail: true } });

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept bail as number", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { bail: 3 } });

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept maxWorkers as number", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { maxWorkers: 4 } });

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept maxWorkers as string", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { maxWorkers: "50%" } });

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept testEnvironmentOptions as string", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { testEnvironmentOptions: "{}" } });

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept passWithNoTests", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { passWithNoTests: true } });

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it('should accept parallel as "auto"', ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ parallel: "auto" });

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept parallel as integer >= 1", ({ expect }) => {
				expect.assertions(2);

				expect(configSchema({ parallel: 1 })).not.toBeInstanceOf(type.errors);
				expect(configSchema({ parallel: 3 })).not.toBeInstanceOf(type.errors);
			});

			it("should accept omitted parallel", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({});

				expect(result).not.toBeInstanceOf(type.errors);
			});

			it("should accept testEnvironmentOptions as object", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: { testEnvironmentOptions: { url: "http://localhost" } },
				});

				expect(result).not.toBeInstanceOf(type.errors);
			});
		});

		describe("invalid configs", () => {
			it("should reject invalid backend value", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ backend: "not-a-backend" });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject backend with wrong type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ backend: 123 });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject port with wrong type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ port: "abc" });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject timeout with wrong type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ timeout: "slow" });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject a negative projectTimeout", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { projectTimeout: -1 } });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject testMatch with wrong type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { testMatch: "not-an-array" } });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject coverageThreshold with string values", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: { coverageThreshold: { lines: "high" } },
				});

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject snapshotFormat with wrong indent type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: { snapshotFormat: { indent: "four" } },
				});

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject undeclared keys (typos)", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ backends: "studio" });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject verbose with wrong type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { verbose: "yes" } });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject projects with wrong element type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ test: { projects: [123] } });

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject inline project missing required include", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: { projects: [{ test: { displayName: "bad" } }] },
				});

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject inline project missing required displayName", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: { projects: [{ test: { include: ["src/**/*.spec.ts"] } }] },
				});

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject tsconfig field in inline project", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: [
							{
								test: {
									displayName: "core",
									include: ["src/**/*.spec.ts"],
									tsconfig: "tsconfig.spec.json",
								},
							},
						],
					},
				});

				expect(result).toBeInstanceOf(type.errors);
			});

			it("should reject global-only key verbose inside an inline project", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: {
						projects: [
							{
								test: {
									displayName: "core",
									include: ["src/**/*.spec.ts"],
									verbose: true,
								},
							},
						],
					},
				});

				assert(result instanceof type.errors);

				expect(result.summary).toContain("verbose");
			});

			it("should reject parallel: 0", ({ expect }) => {
				expect.assertions(1);

				expect(configSchema({ parallel: 0 })).toBeInstanceOf(type.errors);
			});

			it("should reject parallel with negative value", ({ expect }) => {
				expect.assertions(1);

				expect(configSchema({ parallel: -1 })).toBeInstanceOf(type.errors);
			});

			it("should reject parallel with non-integer value", ({ expect }) => {
				expect.assertions(1);

				expect(configSchema({ parallel: 2.5 })).toBeInstanceOf(type.errors);
			});

			it("should reject parallel with arbitrary string", ({ expect }) => {
				expect.assertions(1);

				expect(configSchema({ parallel: "invalid" })).toBeInstanceOf(type.errors);
			});

			it("should reject parallel with boolean value", ({ expect }) => {
				expect.assertions(1);

				expect(configSchema({ parallel: true })).toBeInstanceOf(type.errors);
			});

			it("should reject formatters with wrong element type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ formatters: [123] });

				expect(result).toBeInstanceOf(type.errors);
			});
		});

		describe("error messages", () => {
			it("should produce readable error for invalid backend", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ backend: "bad" });

				assert(result instanceof type.errors);

				expect(result.summary).toMatchInlineSnapshot(
					'"backend must be "auto", "open-cloud", "r-engine", "studio", "studio-cli" or "studio-mcp""',
				);
			});

			it("should produce readable error for wrong type", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ port: "not-a-number" });

				assert(result instanceof type.errors);

				expect(result.summary).toMatchInlineSnapshot('"port must be a number"');
			});

			it("should produce readable error for undeclared key", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({ backends: "studio" });

				assert(result instanceof type.errors);

				expect(result.summary).toMatchInlineSnapshot('"backends must be removed"');
			});

			it.for([String.raw`Roblox\Plugins`, "~/Plugins"])(
				"should reject a relative pluginsDirectory %s",
				(pluginsDirectory, { expect }) => {
					expect.assertions(1);

					const result = configSchema({ pluginsDirectory });

					assert(result instanceof type.errors);

					expect(result.summary).toBe("pluginsDirectory must be an absolute path");
				},
			);

			it("should produce readable error for nested validation", ({ expect }) => {
				expect.assertions(1);

				const result = configSchema({
					test: { coverageThreshold: { lines: "high" } },
				});

				assert(result instanceof type.errors);

				expect(result.summary).toMatchInlineSnapshot(
					'"test.coverageThreshold.lines must be a number"',
				);
			});
		});
	});

	describe(validateConfig, () => {
		it("should return the config when valid", ({ expect }) => {
			expect.assertions(1);

			const input = { backend: "studio", test: { verbose: true } } satisfies Config;

			expect(validateConfig(input)).toStrictEqual(input);
		});

		it("should throw on invalid config", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ port: "abc" })).toThrow("Invalid config");
		});

		it("should include arktype summary in error message", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ backend: 123 })).toThrow(/must be/);
		});

		it("should let arktype reject non-object input rather than scanning keys", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig(null)).toThrow(/Invalid config/);
		});

		it("should reject jest passthrough key at root with migration directive", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ setupFiles: ["./global.ts"] })).toThrow(
				"jest options must be wrapped in a `test:` block. Move these keys under `test:`: setupFiles",
			);
		});

		it("should accept jest passthrough keys nested under test:", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return validateConfig({
					test: { setupFiles: ["./global.ts"] },
				});
			}).not.toThrow();
		});

		it("should validate types inside test: block", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ test: { setupFiles: 123 } })).toThrow(/setupFiles/);
		});

		it("should list all misplaced jest keys in a single grouped error", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return validateConfig(
					Object.fromEntries([
						["testMatch", ["**/*.spec.ts"]],
						["setupFiles", ["./global.ts"]],
						["coverageThreshold", { lines: 80 }],
					]),
				);
			}).toThrow(
				"jest options must be wrapped in a `test:` block. Move these keys under `test:`: coverageThreshold, setupFiles, testMatch",
			);
		});

		it("should reject a flat root typecheck key with a migration directive", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ typecheck: true })).toThrow(
				"`typecheck` options have moved under `test.typecheck`. Replace these keys: typecheck → test.typecheck.enabled",
			);
		});

		it("should list all migrated typecheck keys with their targets", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return validateConfig(
					Object.fromEntries([
						["typecheckTsconfig", "tsconfig.test.json"],
						["typecheckOnly", true],
						["typecheck", true],
					]),
				);
			}).toThrow(
				"`typecheck` options have moved under `test.typecheck`. Replace these keys: typecheck → test.typecheck.enabled, typecheckOnly → test.typecheck.only, typecheckTsconfig → test.typecheck.tsconfig",
			);
		});

		it("should not treat Object prototype names as migrated typecheck keys", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ constructor: true })).not.toThrow(/typecheck/);
		});

		it("should accept a typecheck object under test:", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return validateConfig({
					test: {
						typecheck: { enabled: true, include: ["**/*.spec-d.ts"], only: false },
					},
				});
			}).not.toThrow();
		});

		it("should accept ignoreSourceErrors in the typecheck object", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return validateConfig({
					test: { typecheck: { enabled: true, ignoreSourceErrors: true } },
				});
			}).not.toThrow();
		});

		it("should accept spawnTimeout in the typecheck object", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return validateConfig({
					test: { typecheck: { enabled: true, spawnTimeout: 5000 } },
				});
			}).not.toThrow();
		});

		it("should reject a non-positive spawnTimeout", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ test: { typecheck: { spawnTimeout: 0 } } })).toThrow(
				/Invalid config/,
			);
		});

		it("should reject unknown keys inside the typecheck object", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ test: { typecheck: { bogus: true } } })).toThrow(
				/Invalid config/,
			);
		});

		it("should accept gameOutput as a string", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ gameOutput: "logs.json" })).not.toThrow();
		});

		it("should accept gameOutput as true", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ gameOutput: true })).not.toThrow();
		});

		it("should reject gameOutput as false", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ gameOutput: false })).toThrow(/Invalid config/);
		});

		it("should accept outputFile as a string", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ outputFile: "results.json" })).not.toThrow();
		});

		it("should accept outputFile as true", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ outputFile: true })).not.toThrow();
		});

		it("should reject outputFile as false", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ outputFile: false })).toThrow(/Invalid config/);
		});

		it("should accept workspace.gameOutput as true", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ workspace: { gameOutput: true } })).not.toThrow();
		});

		it("should accept workspace.outputFile as true", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ workspace: { outputFile: true } })).not.toThrow();
		});

		it("should reject workspace.outputFile as a string", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ workspace: { outputFile: "results.json" } })).toThrow(
				/Invalid config/,
			);
		});

		it("should reject workspace.gameOutput as a string", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ workspace: { gameOutput: "logs.json" } })).toThrow(
				/Invalid config/,
			);
		});

		it("should reject workspace.gameOutput as false", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ workspace: { gameOutput: false } })).toThrow(
				/Invalid config/,
			);
		});

		it("should reject unknown keys inside workspace", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ workspace: { unknown: true } })).toThrow(
				/Invalid config/,
			);
		});

		it("should accept workspace.root with workspace.packages", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return validateConfig({ workspace: { packages: ["packages/*"], root: "." } });
			}).not.toThrow();
		});

		it("should reject workspace.packages without workspace.root", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ workspace: { packages: ["packages/*"] } })).toThrow(
				/workspace\.root.*workspace\.packages.*together/s,
			);
		});

		it("should reject workspace.root without workspace.packages", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ workspace: { root: "." } })).toThrow(
				/workspace\.root.*workspace\.packages.*together/s,
			);
		});

		it("should accept workspace.root/packages alongside gameOutput", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return validateConfig({
					workspace: { gameOutput: true, packages: ["packages/*"], root: "." },
				});
			}).not.toThrow();
		});

		it("should reject test.slowTestThreshold of 0", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ test: { slowTestThreshold: 0 } })).toThrow(
				/slowTestThreshold/,
			);
		});

		it("should reject negative test.slowTestThreshold", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ test: { slowTestThreshold: -100 } })).toThrow(
				/slowTestThreshold/,
			);
		});

		it("should reject NaN test.slowTestThreshold", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ test: { slowTestThreshold: NaN } })).toThrow(
				/slowTestThreshold/,
			);
		});

		it("should accept positive test.slowTestThreshold", ({ expect }) => {
			expect.assertions(1);

			expect(() => validateConfig({ test: { slowTestThreshold: 500 } })).not.toThrow();
		});
	});

	describe(projectConfigFileSchema, () => {
		it("should unwrap a defineProject wrapper to its test block", ({ expect }) => {
			expect.assertions(1);

			expect(
				projectConfigFileSchema({ test: { displayName: "client", include: ["src/**"] } }),
			).toStrictEqual({ displayName: "client", include: ["src/**"] });
		});
	});

	describe(projectConfigLayerSchema, () => {
		it("should accept a file that leaves displayName to the file it extends", ({ expect }) => {
			expect.assertions(1);

			expect(projectConfigLayerSchema({ testMatch: ["**/*.spec"] })).toStrictEqual({
				testMatch: ["**/*.spec"],
			});
		});

		it("should refuse an undeclared key", ({ expect }) => {
			expect.assertions(1);

			expect(projectConfigLayerSchema({ includes: [] })).toBeInstanceOf(type.errors);
		});
	});

	describe(assertNoLegacyKeys, () => {
		it("should leave a value that is not a record alone", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				assertNoLegacyKeys([]);
			}).not.toThrow();
		});
	});
});
