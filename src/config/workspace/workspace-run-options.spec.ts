import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import { describe, it, vi } from "vitest";

import { expectedDefaultFormatters } from "#test/helpers/unit/config-default-formatters.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import type { CliOptions } from "../resolved/resolved-config.ts";
import { buildWorkspaceRunOptions } from "./workspace-run-options.ts";

function emptyCli(): CliOptions {
	return {};
}

describe(buildWorkspaceRunOptions, () => {
	it.for([
		["backend", { backend: "open-cloud" }, { backend: "studio" }],
		["color", { color: true }, { color: false }],
		["formatters", { formatters: ["json"] }, { formatters: ["agent"] }],
		["port", { port: 1 }, { port: 2 }],
		["silent", { test: { silent: true } }, { test: { silent: false } }],
		["gameOutput", { gameOutput: "a.log" }, { gameOutput: "b.log" }],
		["outputFile", { outputFile: "a.json" }, { outputFile: "b.json" }],
		["parallel", { parallel: 1 }, { parallel: 2 }],
		["placeId", { placeId: "1" }, { placeId: "2" }],
		["studioPath", { studioPath: "a.exe" }, { studioPath: "b.exe" }],
		["hiddenDesktop", { hiddenDesktop: true }, { hiddenDesktop: false }],
		["pluginsDirectory", { pluginsDirectory: "/a" }, { pluginsDirectory: "/b" }],
		["universeId", { universeId: "1" }, { universeId: "2" }],
		["rEnginePath", { rEnginePath: "a/r-engine" }, { rEnginePath: "b/r-engine" }],
		["workers", { workers: { max: 2 } }, { workers: { max: 4 } }],
		["bootProbeTimeout", { bootProbeTimeout: 1 }, { bootProbeTimeout: 2 }],
		["uploadCache", { uploadCache: true }, { uploadCache: false }],
		["showLuau", { showLuau: true }, { showLuau: false }],
		["verbose", { test: { verbose: true } }, { test: { verbose: false } }],
		[
			"slowTestThreshold",
			{ test: { slowTestThreshold: 1 } },
			{ test: { slowTestThreshold: 2 } },
		],
		[
			"workspace.gameOutput",
			{ workspace: { gameOutput: true } },
			{ workspace: { gameOutput: false } },
		],
		[
			"workspace.outputFile",
			{ workspace: { outputFile: true } },
			{ workspace: { outputFile: false } },
		],
	] as const)(
		"should identify a %s consensus conflict exactly",
		([field, first, second], { expect }) => {
			expect.assertions(1);

			let captured: unknown;
			try {
				buildWorkspaceRunOptions({
					cli: {},
					perPackageConfigs: fromAny([
						{ name: "alpha", config: first },
						{ name: "beta", config: second },
					]),
					platform: "linux",
				});
			} catch (err) {
				captured = err;
			}

			expect(captured).toMatchObject({ name: "WorkspaceConsensusError", field });
		},
	);

	it("should enable workspace bail only when the CLI flag is true", ({ expect }) => {
		expect.assertions(1);

		expect(
			buildWorkspaceRunOptions({
				cli: { bail: true },
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			}).bail,
		).toBeTrue();
	});

	it("should leave workspace bail off when the CLI flag is absent", ({ expect }) => {
		expect.assertions(1);

		expect(
			buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			}).bail,
		).toBeFalse();
	});

	describe("happy path: per-package consensus", () => {
		it("should use the agreed value when every package declares the same value", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: { backend: "open-cloud" } },
					{ name: "beta", config: { backend: "open-cloud" } },
				],
				platform: "linux",
			});

			expect(result.backend).toBe("open-cloud");
		});

		it("should treat deep-equal arrays as agreement", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: { formatters: ["json"] } },
					{ name: "beta", config: { formatters: ["json"] } },
				],
				platform: "linux",
			});

			expect(result.formatters).toStrictEqual(["json"]);
		});

		it("should read silent from test.silent in the raw config", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: { test: { silent: true } } },
					{ name: "beta", config: { test: { silent: true } } },
				],
				platform: "linux",
			});

			expect(result.silent).toBeTrue();
		});

		it("should read verbose and slowTestThreshold from the test block", ({ expect }) => {
			expect.assertions(1);

			const config = { test: { slowTestThreshold: 3, verbose: true } };
			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config },
					{ name: "beta", config },
				],
				platform: "linux",
			});

			expect(result).toMatchObject({ slowTestThreshold: 3, verbose: true });
		});

		it("should let --no-show-luau override the packages' showLuau", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: { showLuau: false },
				perPackageConfigs: [{ name: "alpha", config: { showLuau: true } }],
				platform: "linux",
			});

			expect(result.showLuau).toBeFalse();
		});
	});

	describe("workspace.packages convergence", () => {
		it("should throw when packages disagree on workspace.packages", ({ expect }) => {
			expect.assertions(1);

			let thrown: unknown;
			try {
				buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{
							name: "alpha",
							config: { workspace: { packages: ["packages/*"], root: "/r" } },
						},
						{
							name: "beta",
							config: { workspace: { packages: ["libs/*"], root: "/r" } },
						},
					],
					platform: "linux",
				});
			} catch (err) {
				thrown = err;
			}

			expect(thrown).toMatchObject({
				name: "WorkspaceConsensusError",
				message: expect.stringContaining("workspace.packages"),
			});
		});

		it("should throw when packages disagree on workspace.root", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{
							name: "alpha",
							config: { workspace: { packages: ["packages/*"], root: "/a" } },
						},
						{
							name: "beta",
							config: { workspace: { packages: ["packages/*"], root: "/b" } },
						},
					],
					platform: "linux",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});

		it("should not throw when every package agrees on workspace.root/packages", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{
							name: "alpha",
							config: { workspace: { packages: ["packages/*"], root: "/r" } },
						},
						{
							name: "beta",
							config: { workspace: { packages: ["packages/*"], root: "/r" } },
						},
					],
					platform: "linux",
				});
			}).not.toThrow();
		});
	});

	describe("default-config fallback", () => {
		it("should fall back to DEFAULT_CONFIG when no package declares the field", ({
			expect,
		}) => {
			expect.assertions(4);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: {} },
					{ name: "beta", config: {} },
				],
				platform: "linux",
			});

			expect(result.backend).toBe(createResolvedConfig().backend);
			expect(result.color).toBe(createResolvedConfig().color);
			expect(result.silent).toBe(createResolvedConfig().silent);
			expect(result.port).toBe(createResolvedConfig().port);
		});

		it("should leave optional fields undefined when no one declares them", ({ expect }) => {
			expect.assertions(3);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			});

			expect(result.placeId).toBeUndefined();
			expect(result.universeId).toBeUndefined();
			expect(result.parallel).toBeUndefined();
		});

		it("should fall back to the env-detected default formatter list", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			});

			expect(result.formatters).toStrictEqual(expectedDefaultFormatters());
		});
	});

	describe("mixed-values conflict", () => {
		it("should throw WorkspaceConsensusError when packages declare different values", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{ name: "alpha", config: { backend: "open-cloud" } },
						{ name: "beta", config: { backend: "studio" } },
					],
					platform: "linux",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});

		it("should reject mixed values for deep-compared arrays", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{ name: "alpha", config: { formatters: ["json"] } },
						{ name: "beta", config: { formatters: ["agent"] } },
					],
					platform: "linux",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});
	});

	describe("partial-declaration conflict", () => {
		it("should throw when some packages declare and others omit", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{ name: "alpha", config: { backend: "open-cloud" } },
						{ name: "beta", config: {} },
					],
					platform: "linux",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});
	});

	describe("cli override", () => {
		it("should let a CLI flag beat per-package disagreement", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: { backend: "open-cloud" },
				perPackageConfigs: [
					{ name: "alpha", config: { backend: "auto" } },
					{ name: "beta", config: { backend: "studio" } },
				],
				platform: "linux",
			});

			expect(result.backend).toBe("open-cloud");
		});

		it("should let a CLI silent override beat per-package disagreement", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: { silent: true },
				perPackageConfigs: [
					{ name: "alpha", config: { test: { silent: false } } },
					{ name: "beta", config: {} },
				],
				platform: "linux",
			});

			expect(result.silent).toBeTrue();
		});

		it("should let CLI formatters override per-package values", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: { formatters: ["json"] },
				perPackageConfigs: [
					{ name: "alpha", config: { formatters: ["agent"] } },
					{ name: "beta", config: { formatters: ["default"] } },
				],
				platform: "linux",
			});

			expect(result.formatters).toStrictEqual(["json"]);
		});

		it("should let CLI override an optional field (placeId/universeId/parallel)", ({
			expect,
		}) => {
			expect.assertions(3);

			const result = buildWorkspaceRunOptions({
				cli: { parallel: 4, placeId: "p", universeId: "u" },
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			});

			expect(result.placeId).toBe("p");
			expect(result.universeId).toBe("u");
			expect(result.parallel).toBe(4);
		});
	});

	describe("hiddenDesktop resolution", () => {
		it("should let the CLI override per-package hiddenDesktop", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: { hiddenDesktop: true },
				perPackageConfigs: [{ name: "alpha", config: { hiddenDesktop: false } }],
				platform: "linux",
			});

			expect(result.hiddenDesktop).toBeTrue();
		});

		it("should leave hiddenDesktop to the platform default when no package sets it", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: {},
				perPackageConfigs: [
					{ name: "alpha", config: {} },
					{ name: "beta", config: {} },
				],
				platform: "linux",
			});

			expect(result.hiddenDesktop).toBeUndefined();
		});

		it("should reject a hiddenDesktop opt-out only some packages declare", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: {},
					perPackageConfigs: [
						{ name: "alpha", config: { hiddenDesktop: false } },
						{ name: "beta", config: {} },
					],
					platform: "win32",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});

		it.for(["win32", "darwin"] as const)(
			"should accept hiddenDesktop true beside an unset package on %s",
			(platform, { expect }) => {
				expect.assertions(1);

				const result = buildWorkspaceRunOptions({
					cli: {},
					perPackageConfigs: [
						{ name: "alpha", config: { hiddenDesktop: true } },
						{ name: "beta", config: {} },
					],
					platform,
				});

				expect(result.hiddenDesktop).toBeTrue();
			},
		);

		it("should accept hiddenDesktop false beside an unset package on linux", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: {},
				perPackageConfigs: [
					{ name: "alpha", config: { hiddenDesktop: false } },
					{ name: "beta", config: {} },
				],
				platform: "linux",
			});

			expect(result.hiddenDesktop).toBeFalse();
		});

		it("should reject hiddenDesktop true beside an unset package on linux", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: {},
					perPackageConfigs: [
						{ name: "alpha", config: { hiddenDesktop: true } },
						{ name: "beta", config: {} },
					],
					platform: "linux",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});
	});

	describe("studioPath resolution", () => {
		it("should let the CLI override studioPath for studio-cli workspace runs", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: { studioPath: "C:/custom/RobloxStudioBeta.exe" },
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			});

			expect(result.studioPath).toBe("C:/custom/RobloxStudioBeta.exe");
		});

		it("should propagate per-package studioPath when all agree", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: {},
				perPackageConfigs: [
					{ name: "alpha", config: { studioPath: "C:/s.exe" } },
					{ name: "beta", config: { studioPath: "C:/s.exe" } },
				],
				platform: "linux",
			});

			expect(result.studioPath).toBe("C:/s.exe");
		});

		it("should leave studioPath undefined when no one declares it", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: {},
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			});

			expect(result.studioPath).toBeUndefined();
		});
	});

	describe("pluginsDirectory resolution", () => {
		it("should propagate per-package pluginsDirectory when all agree", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: {},
				perPackageConfigs: [
					{ name: "alpha", config: { pluginsDirectory: "/plugins" } },
					{ name: "beta", config: { pluginsDirectory: "/plugins" } },
				],
				platform: "linux",
			});

			expect(result.pluginsDirectory).toBe("/plugins");
		});

		it("should leave pluginsDirectory out when no one declares it", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: {},
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			});

			expect(result).not.toHaveProperty("pluginsDirectory");
		});
	});

	it("should carry the r-engine path and workers every package agrees on", ({ expect }) => {
		expect.assertions(1);

		const result = buildWorkspaceRunOptions({
			cli: {},
			perPackageConfigs: [
				{ name: "alpha", config: { rEnginePath: "tools/r-engine", workers: { max: 3 } } },
				{ name: "beta", config: { rEnginePath: "tools/r-engine", workers: { max: 3 } } },
			],
			platform: "linux",
		});

		expect(result).toMatchObject({ rEnginePath: "tools/r-engine", workers: { max: 3 } });
	});

	describe("optional-field consensus", () => {
		it("should propagate per-package universeId when all agree", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: {},
				perPackageConfigs: [
					{ name: "alpha", config: { universeId: "shared-universe" } },
					{ name: "beta", config: { universeId: "shared-universe" } },
				],
				platform: "linux",
			});

			expect(result.universeId).toBe("shared-universe");
		});
	});

	describe("env-driven formatter defaults", () => {
		it("should append github-actions when GITHUB_ACTIONS env is true", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("GITHUB_ACTIONS", "true");

			const result = buildWorkspaceRunOptions({
				cli: {},
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
			});

			expect(result.formatters).toContain("github-actions");
		});
	});

	describe("gameOutput (aggregated)", () => {
		it("should resolve a unanimous string path against the workspace root", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: { gameOutput: "logs.json" } },
					{ name: "beta", config: { gameOutput: "logs.json" } },
				],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.gameOutput).toBe(path.join("/repo", "logs.json"));
		});

		it("should expand `true` to game-output.log under the workspace root", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: { gameOutput: true } },
					{ name: "beta", config: { gameOutput: true } },
				],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.gameOutput).toBe(path.join("/repo", "game-output.log"));
		});

		it("should leave an absolute path untouched", ({ expect }) => {
			expect.assertions(1);

			const absolute = path.resolve("/abs/logs.json");
			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: { gameOutput: absolute } }],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.gameOutput).toBe(absolute);
		});

		it("should be undefined when no package declares gameOutput", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.gameOutput).toBeUndefined();
		});

		it("should let the CLI flag override per-package values", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: { gameOutput: "cli.json" },
				perPackageConfigs: [{ name: "alpha", config: { gameOutput: "pkg.json" } }],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.gameOutput).toBe(path.join("/repo", "cli.json"));
		});

		it("should throw WorkspaceConsensusError when `true` and a string disagree", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{ name: "alpha", config: { gameOutput: true } },
						{ name: "beta", config: { gameOutput: "game-output.log" } },
					],
					platform: "linux",
					workspaceRoot: "/repo",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});
	});

	describe("workspace.gameOutput (per-package files)", () => {
		it("should be true when every package declares it", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: { workspace: { gameOutput: true } } },
					{ name: "beta", config: { workspace: { gameOutput: true } } },
				],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.workspaceGameOutput).toBeTrue();
		});

		it("should be false when no package declares it", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.workspaceGameOutput).toBeFalse();
		});

		it("should throw WorkspaceConsensusError when only some packages declare it", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{ name: "alpha", config: { workspace: { gameOutput: true } } },
						{ name: "beta", config: {} },
					],
					platform: "linux",
					workspaceRoot: "/repo",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});
	});

	describe("outputFile (aggregated)", () => {
		it("should expand `true` to jest-output.log under the workspace root", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: { outputFile: true } },
					{ name: "beta", config: { outputFile: true } },
				],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.outputFile).toBe(path.join("/repo", "jest-output.log"));
		});

		it("should resolve a unanimous string path against the workspace root", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: { outputFile: "results.json" } }],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.outputFile).toBe(path.join("/repo", "results.json"));
		});

		it("should be undefined when no package declares outputFile", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.outputFile).toBeUndefined();
		});

		it("should let the CLI flag override per-package values", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: { outputFile: "cli.json" },
				perPackageConfigs: [{ name: "alpha", config: { outputFile: "pkg.json" } }],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.outputFile).toBe(path.join("/repo", "cli.json"));
		});

		it("should throw WorkspaceConsensusError when `true` and a string disagree", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{ name: "alpha", config: { outputFile: true } },
						{ name: "beta", config: { outputFile: "jest-output.log" } },
					],
					platform: "linux",
					workspaceRoot: "/repo",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});
	});

	describe("workspace.outputFile (per-package files)", () => {
		it("should be true when every package declares it", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [
					{ name: "alpha", config: { workspace: { outputFile: true } } },
					{ name: "beta", config: { workspace: { outputFile: true } } },
				],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.workspaceOutputFile).toBeTrue();
		});

		it("should be false when no package declares it", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: {} }],
				platform: "linux",
				workspaceRoot: "/repo",
			});

			expect(result.workspaceOutputFile).toBeFalse();
		});

		it("should throw WorkspaceConsensusError when only some packages declare it", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(() => {
				return buildWorkspaceRunOptions({
					cli: emptyCli(),
					perPackageConfigs: [
						{ name: "alpha", config: { workspace: { outputFile: true } } },
						{ name: "beta", config: {} },
					],
					platform: "linux",
					workspaceRoot: "/repo",
				});
			}).toThrow(expect.objectContaining({ name: "WorkspaceConsensusError" }));
		});
	});

	describe("selection scope", () => {
		it("should ignore packages not passed in perPackageConfigs", ({ expect }) => {
			expect.assertions(1);

			const result = buildWorkspaceRunOptions({
				cli: emptyCli(),
				perPackageConfigs: [{ name: "alpha", config: { backend: "open-cloud" } }],
				platform: "linux",
			});

			expect(result.backend).toBe("open-cloud");
		});
	});
});
