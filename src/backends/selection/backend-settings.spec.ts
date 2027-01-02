import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import process from "node:process";
import { describe, it, vi } from "vitest";

import { headlessStudioInstall } from "#test/helpers/unit/headless-studio-install.ts";
import { StudioNotFoundError } from "../studio/not-found-error.ts";
import type { BackendSettings, BackendSettingsRequest } from "./backend-settings.ts";
import {
	isStudioDiscoverable,
	resolveBackendSettings as resolveSettings,
} from "./backend-settings.ts";
import type { StudioInstalledCheck } from "./selection.ts";

const STUDIO_EXECUTABLE = "Studio/RobloxStudioBeta.exe";

type BackendConfig = BackendSettingsRequest["config"];

function resolveBackendSettings(
	request: Partial<BackendSettingsRequest> &
		Pick<BackendSettingsRequest, "cli" | "config" | "isStudioInstalled">,
): BackendSettings {
	return resolveSettings({
		childProcess: headlessStudioInstall({ channel: "production" }).childProcess,
		fileSystem: createMemoryFileSystem().fileSystem,
		platform: "win32",
		workspace: false,
		...request,
	});
}

function stubNoStudioPath(): void {
	vi.stubEnv("JEST_ROBLOX_STUDIO_PATH", undefined);
}

function stubNoCredentials(): void {
	for (const prefix of ["ROBLOX_", "JEST_ROBLOX_"]) {
		vi.stubEnv(`${prefix}OPEN_CLOUD_API_KEY`, undefined);
		vi.stubEnv(`${prefix}UNIVERSE_ID`, undefined);
		vi.stubEnv(`${prefix}PLACE_ID`, undefined);
	}
}

function makeConfig(overrides: Partial<BackendConfig> = {}): BackendConfig {
	return { backend: "studio-cli", port: 3001, ...overrides };
}

function resolveKind(
	config: Pick<BackendConfig, "backend" | "studioPath">,
	isStudioInstalled: StudioInstalledCheck,
): string {
	return resolveBackendSettings({
		cli: { apiKey: "key", placeId: "place", universeId: "universe" },
		config: makeConfig(config),
		isStudioInstalled,
	}).kind;
}

describe("backend-settings", () => {
	describe(isStudioDiscoverable, () => {
		it("should find Studio where discovery finds an executable", ({ expect }) => {
			expect.assertions(1);

			expect(isStudioDiscoverable("win32", { discover: () => STUDIO_EXECUTABLE })).toBeTrue();
		});

		it("should not find Studio where discovery finds none", ({ expect }) => {
			expect.assertions(1);

			expect(
				isStudioDiscoverable("win32", {
					discover: () => {
						throw new StudioNotFoundError("Roblox Studio not found.");
					},
				}),
			).toBeFalse();
		});

		it("should report an error that stops discovery", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return isStudioDiscoverable("win32", {
					discover: () => {
						throw new Error("EPERM: operation not permitted");
					},
				});
			}).toThrowWithMessage(Error, "EPERM: operation not permitted");
		});

		it("should leave discovery warnings to the run that starts Studio", ({ expect }) => {
			expect.assertions(3);

			const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
			const discover = vi.fn<
				(options: {
					readonly platform: NodeJS.Platform;
					readonly warn: () => void;
				}) => string
			>(({ warn }) => {
				warn();
				return STUDIO_EXECUTABLE;
			});

			expect(isStudioDiscoverable("darwin", { discover })).toBeTrue();
			expect(discover).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ platform: "darwin" }),
			);
			expect(stderr).not.toHaveBeenCalled();
		});

		it("should not look for Studio while discovery is off", ({ expect }) => {
			expect.assertions(2);

			const discover = vi.fn<() => string>(() => STUDIO_EXECUTABLE);

			expect(
				isStudioDiscoverable("win32", { discover, isDiscoveryOn: () => false }),
			).toBeFalse();
			expect(discover).not.toHaveBeenCalled();
		});

		it("should reject an unknown JEST_ROBLOX_STUDIO_DISCOVERY value", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_STUDIO_DISCOVERY", "true");

			expect(() => {
				return isStudioDiscoverable("win32", {
					discover: () => {
						throw new Error("Roblox Studio not found.");
					},
				});
			}).toThrowWithMessage(Error, 'JEST_ROBLOX_STUDIO_DISCOVERY must be "on" or "off"');
		});
	});

	describe("auto backend", () => {
		it("should select studio-cli when Studio is installed", ({ expect }) => {
			expect.assertions(2);

			stubNoStudioPath();
			vi.spyOn(process.stderr, "write").mockReturnValue(true);
			const isStudioInstalled = vi.fn<StudioInstalledCheck>(() => true);

			expect(resolveKind({ backend: "auto" }, isStudioInstalled)).toBe("studio-cli");
			expect(isStudioInstalled).toHaveBeenCalledExactlyOnceWith("win32");
		});

		it("should select open-cloud when Studio is not installed", ({ expect }) => {
			expect.assertions(1);

			stubNoStudioPath();
			vi.spyOn(process.stderr, "write").mockReturnValue(true);

			expect(resolveKind({ backend: "auto" }, () => false)).toBe("open-cloud");
		});

		it.for(["open-cloud", "r-engine", "studio", "studio-cli", "studio-mcp"] as const)(
			"should keep an explicit %s backend",
			(backend, { expect }) => {
				expect.assertions(1);

				expect(resolveKind({ backend }, () => backend !== "studio-cli")).toBe(backend);
			},
		);

		it("should select studio-cli when a Studio path is configured", ({ expect }) => {
			expect.assertions(1);

			vi.spyOn(process.stderr, "write").mockReturnValue(true);

			expect(
				resolveKind({ backend: "auto", studioPath: "missing/Studio.exe" }, () => false),
			).toBe("studio-cli");
		});

		it("should select studio-cli when the environment names a Studio path", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_STUDIO_PATH", "missing/Studio.exe");
			vi.spyOn(process.stderr, "write").mockReturnValue(true);

			expect(resolveKind({ backend: "auto" }, () => false)).toBe("studio-cli");
		});

		it("should ignore an empty Studio path in the environment", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_STUDIO_PATH", "");
			vi.spyOn(process.stderr, "write").mockReturnValue(true);

			expect(resolveKind({ backend: "auto" }, () => false)).toBe("open-cloud");
		});

		it("should name the backend it selects", ({ expect }) => {
			expect.assertions(1);

			stubNoStudioPath();
			const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
			resolveKind({ backend: "auto" }, () => true);
			resolveKind({ backend: "auto" }, () => false);

			expect(stderr.mock.calls).toStrictEqual([
				[
					"Backend: studio-cli (Studio installed; Studio channel is production, not zheadlessdaemon)\n",
				],
				["Backend: open-cloud (Studio not found)\n"],
			]);
		});

		it("should name no backend that the config names", ({ expect }) => {
			expect.assertions(1);

			const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
			resolveKind({ backend: "studio-cli" }, () => true);

			expect(stderr).not.toHaveBeenCalled();
		});
	});

	describe(resolveSettings, () => {
		it("should give the attached studio backend its port", ({ expect }) => {
			expect.assertions(1);

			const settings = resolveBackendSettings({
				cli: {},
				config: makeConfig({ backend: "studio", port: 4000 }),
				isStudioInstalled: () => false,
			});

			expect(settings).toStrictEqual({ kind: "studio", port: 4000 });
		});

		it("should give studio-cli its config and the CLI-only headed flag", ({ expect }) => {
			expect.assertions(1);

			const settings = resolveBackendSettings({
				cli: { headed: true },
				config: makeConfig({
					hiddenDesktop: false,
					pluginsDirectory: "plugins",
					studioHost: "off",
					studioPath: STUDIO_EXECUTABLE,
				}),
				isStudioInstalled: () => false,
			});

			expect(settings).toStrictEqual({
				headed: true,
				hiddenDesktop: false,
				kind: "studio-cli",
				pluginsDirectory: "plugins",
				studioHost: "off",
				studioPath: STUDIO_EXECUTABLE,
			});
		});

		it("should give studio-mcp the configured Studio path", ({ expect }) => {
			expect.assertions(1);

			const settings = resolveBackendSettings({
				cli: { headed: true },
				config: makeConfig({ backend: "studio-mcp", studioPath: STUDIO_EXECUTABLE }),
				isStudioInstalled: () => true,
			});

			expect(settings).toStrictEqual({
				isAutoSelected: false,
				kind: "studio-mcp",
				studioPath: STUDIO_EXECUTABLE,
			});
		});

		it("should name studio-mcp and mark it when auto selects it", ({ expect }) => {
			expect.assertions(2);

			const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
			const { childProcess, studioPath } = headlessStudioInstall();
			const settings = resolveBackendSettings({
				childProcess,
				cli: {},
				config: makeConfig({ backend: "auto", studioPath }),
				environment: {},
				fileSystem: createMemoryFileSystem({ [studioPath]: "studio" }).fileSystem,
				isStudioInstalled: () => false,
				platform: "win32",
			});

			expect(settings).toStrictEqual({
				isAutoSelected: true,
				kind: "studio-mcp",
				studioPath,
			});
			expect(stderr.mock.calls).toStrictEqual([
				["Backend: studio-mcp (Headless Studio available)\n"],
			]);
		});

		it("should default the r-engine executable to the one on PATH", ({ expect }) => {
			expect.assertions(1);

			const settings = resolveBackendSettings({
				cli: {},
				config: makeConfig({ backend: "r-engine" }),
				isStudioInstalled: () => false,
			});

			expect(settings).toStrictEqual({
				kind: "r-engine",
				rEnginePath: "r-engine",
				workers: { isolate: false, max: "auto" },
			});
		});

		it("should select the configured r-engine executable", ({ expect }) => {
			expect.assertions(1);

			const settings = resolveBackendSettings({
				cli: {},
				config: makeConfig({ backend: "r-engine", rEnginePath: "tools/r-engine" }),
				isStudioInstalled: () => false,
			});

			expect(settings).toStrictEqual({
				kind: "r-engine",
				rEnginePath: "tools/r-engine",
				workers: { isolate: false, max: "auto" },
			});
		});

		it("should let CLI ids beat the environment, and the environment beat config ids", ({
			expect,
		}) => {
			expect.assertions(1);

			stubNoCredentials();
			vi.stubEnv("JEST_ROBLOX_OPEN_CLOUD_API_KEY", "env-key");
			vi.stubEnv("JEST_ROBLOX_UNIVERSE_ID", "env-universe");

			const settings = resolveBackendSettings({
				cli: { placeId: "cli-place" },
				config: makeConfig({
					backend: "open-cloud",
					placeId: "config-place",
					universeId: "config-universe",
				}),
				isStudioInstalled: () => false,
			});

			expect(settings).toStrictEqual({
				credentials: {
					apiKey: "env-key",
					placeId: "cli-place",
					universeId: "env-universe",
				},
				kind: "open-cloud",
			});
		});
	});
});
