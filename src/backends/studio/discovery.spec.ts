import type { MemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import process from "node:process";
import { describe, it, vi } from "vitest";

import type { FileSystem } from "../../file-system/file-system.ts";
import {
	configuredStudioHome,
	discoverEnvironmentStudioPath,
	discoverStudioPath,
	discoverUserDirectories,
	type StudioDiscoveryOptions,
} from "./discovery.ts";
import { StudioNotFoundError } from "./not-found-error.ts";

const WIN_ENV = { LOCALAPPDATA: "C:/Users/dev/AppData/Local" };
const MACOS_EXE = "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio";
const MACOS_BETA_EXE = "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudioBeta";

const READ_ERROR_HINT =
	"Set studioPath (config key, --studioPath, or JEST_ROBLOX_STUDIO_PATH), " +
	"or run the tests with --backend open-cloud.";

function seed(files: Record<string, string> = {}): MemoryFileSystem {
	return createMemoryFileSystem(files);
}

function deniedError(call: string): Error {
	return Object.assign(new Error(`EPERM: operation not permitted, ${call}`), { code: "EPERM" });
}

function versionExe(version: string): string {
	return `C:/Users/dev/AppData/Local/Roblox/Versions/${version}/RobloxStudioBeta.exe`;
}

function denyStat(fileSystem: FileSystem, failures: Record<string, Error>): void {
	const stat = fileSystem.statSync.bind(fileSystem);
	vi.spyOn(fileSystem, "statSync").mockImplementation(
		fromAny((...args: Parameters<typeof stat>) => {
			const failure = failures[String(args[0])];
			if (failure !== undefined) {
				throw failure;
			}

			return stat(...args);
		}),
	);
}

function searchFailure(options: StudioDiscoveryOptions): unknown {
	try {
		return discoverStudioPath(options);
	} catch (err) {
		return err;
	}
}

describe("discovery", () => {
	describe(discoverStudioPath, () => {
		it("should return the override when the file exists", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({ "C:/custom/RobloxStudioBeta.exe": "binary" });

			expect(
				discoverStudioPath({
					fileSystem,
					override: "C:/custom/RobloxStudioBeta.exe",
					platform: "win32",
				}),
			).toBe("C:/custom/RobloxStudioBeta.exe");
		});

		it("should throw a clear error when the override does not exist", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed();

			expect(() => {
				return discoverStudioPath({
					fileSystem,
					override: "C:/missing/RobloxStudioBeta.exe",
					platform: "win32",
				});
			}).toThrow(/studioPath override: C:\/missing\/RobloxStudioBeta\.exe/);
		});

		it("should throw when the override points at a directory, not a file", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({ "C:/studio-dir/placeholder": "x" });

			expect(() => {
				return discoverStudioPath({
					fileSystem,
					override: "C:/studio-dir",
					platform: "win32",
				});
			}).toThrow(/studioPath override is not a file/);
		});

		it("should find RobloxStudioBeta.exe under the Windows Versions directory", ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = seed({ [versionExe("version-abc")]: "binary" });

			expect(
				discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" }),
			).toBe(versionExe("version-abc"));
		});

		it("should pick the newest Studio executable by mtime across versions", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = seed({
				[versionExe("version-1")]: "mid",
				[versionExe("version-2")]: "new",
				[versionExe("version-3")]: "old",
			});
			volume.utimesSync(versionExe("version-1"), new Date(5000), new Date(5000));
			volume.utimesSync(versionExe("version-2"), new Date(9000), new Date(9000));
			volume.utimesSync(versionExe("version-3"), new Date(1000), new Date(1000));

			expect(
				discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" }),
			).toBe(versionExe("version-2"));
		});

		it("should keep the first Studio executable when modification times are equal", ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem, volume } = seed({
				[versionExe("version-1")]: "first",
				[versionExe("version-2")]: "second",
			});
			volume.utimesSync(versionExe("version-1"), new Date(5000), new Date(5000));
			volume.utimesSync(versionExe("version-2"), new Date(5000), new Date(5000));

			expect(
				discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" }),
			).toBe(versionExe("version-1"));
		});

		it("should skip version entries that are files and those missing the executable", ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = seed({
				"C:/Users/dev/AppData/Local/Roblox/Versions/loose-file": "not-a-dir",
				"C:/Users/dev/AppData/Local/Roblox/Versions/version-empty/other.dll": "x",
				[versionExe("version-real")]: "binary",
			});
			const stat = vi.spyOn(fileSystem, "statSync");

			expect(
				discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" }),
			).toBe(versionExe("version-real"));
			expect(stat).not.toHaveBeenCalledWith(expect.stringContaining("loose-file"), {
				throwIfNoEntry: false,
			});
		});

		it("should throw a not-found error when no Studio executable exists on Windows", ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = seed({
				"C:/Users/dev/AppData/Local/Roblox/Versions/version-empty/x.dll": "x",
			});

			expect(() => {
				return discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" });
			}).toThrowWithMessage(
				StudioNotFoundError,
				"Roblox Studio not found: no version folder in " +
					"C:/Users/dev/AppData/Local/Roblox/Versions holds RobloxStudioBeta.exe. " +
					"Install Roblox Studio, or set studioPath " +
					"(config key, --studioPath, or JEST_ROBLOX_STUDIO_PATH).",
			);
		});

		it("should throw a not-found error when the Versions directory is absent", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = seed();
			function discover(): string {
				return discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" });
			}

			expect(discover).toThrow(
				expect.objectContaining({ cause: expect.objectContaining({ code: "ENOENT" }) }),
			);
			expect(discover).toThrowWithMessage(
				StudioNotFoundError,
				"Roblox Studio not found: C:/Users/dev/AppData/Local/Roblox/Versions does not exist. " +
					"Install Roblox Studio, or set studioPath " +
					"(config key, --studioPath, or JEST_ROBLOX_STUDIO_PATH).",
			);
		});

		it("should report the file system error when the Versions directory cannot be read", ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = seed({ [versionExe("version-abc")]: "binary" });
			const cause = deniedError("readdir");
			vi.spyOn(fileSystem, "readdirSync").mockThrow(cause);
			const caught = searchFailure({ environment: WIN_ENV, fileSystem, platform: "win32" });

			expect(caught).not.toBeInstanceOf(StudioNotFoundError);
			expect(caught).toMatchObject({
				cause,
				message:
					"Cannot search for Roblox Studio in C:/Users/dev/AppData/Local/Roblox/Versions: " +
					`EPERM: operation not permitted, readdir. ${READ_ERROR_HINT}`,
			});
		});

		it("should report the first unreadable version folder when no other holds Studio", ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = seed({
				"C:/Users/dev/AppData/Local/Roblox/Versions/version-3/other.dll": "x",
				[versionExe("version-1")]: "binary",
				[versionExe("version-2")]: "binary",
			});
			const cause = deniedError("stat 1");
			denyStat(fileSystem, {
				[versionExe("version-1")]: cause,
				[versionExe("version-2")]: deniedError("stat 2"),
			});
			const caught = searchFailure({ environment: WIN_ENV, fileSystem, platform: "win32" });

			expect(caught).not.toBeInstanceOf(StudioNotFoundError);
			expect(caught).toMatchObject({
				cause,
				message:
					"Cannot search for Roblox Studio in " +
					"C:/Users/dev/AppData/Local/Roblox/Versions/version-1: " +
					`EPERM: operation not permitted, stat 1. ${READ_ERROR_HINT}`,
			});
		});

		it("should use a readable Studio and warn about each folder it skipped", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = seed({
				[versionExe("version-1")]: "binary",
				[versionExe("version-2")]: "binary",
				[versionExe("version-3")]: "binary",
			});
			denyStat(fileSystem, {
				[versionExe("version-1")]: deniedError("stat 1"),
				[versionExe("version-3")]: deniedError("stat 3"),
			});
			const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

			expect(
				discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" }),
			).toBe(versionExe("version-2"));
			expect(stderr.mock.calls).toStrictEqual([
				[
					"Warning: Skipped C:/Users/dev/AppData/Local/Roblox/Versions/version-1 in the " +
						"search for Roblox Studio: EPERM: operation not permitted, stat 1\n",
				],
				[
					"Warning: Skipped C:/Users/dev/AppData/Local/Roblox/Versions/version-3 in the " +
						"search for Roblox Studio: EPERM: operation not permitted, stat 3\n",
				],
			]);
		});

		it("should ignore a version folder that goes away during the search", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = seed({
				[versionExe("version-1")]: "binary",
				[versionExe("version-2")]: "binary",
			});
			const entries = fileSystem.readdirSync("C:/Users/dev/AppData/Local/Roblox/Versions", {
				withFileTypes: true,
			});
			volume.rmSync("C:/Users/dev/AppData/Local/Roblox/Versions/version-1", {
				recursive: true,
			});
			vi.spyOn(fileSystem, "readdirSync").mockReturnValue(fromAny(entries));
			const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);

			expect(
				discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" }),
			).toBe(versionExe("version-2"));
			expect(stderr).not.toHaveBeenCalled();
		});

		it("should report the file system error when the search fails on macOS", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({ [MACOS_EXE]: "binary" });
			vi.spyOn(fileSystem, "statSync").mockThrow(deniedError("stat"));

			expect(() => {
				return discoverStudioPath({ environment: {}, fileSystem, platform: "darwin" });
			}).toThrowWithMessage(
				Error,
				"Cannot search for Roblox Studio in /Applications/RobloxStudio.app/Contents/MacOS: " +
					`EPERM: operation not permitted, stat. ${READ_ERROR_HINT}`,
			);
		});

		it("should throw when LOCALAPPDATA is not set on Windows", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed();

			expect(() => {
				return discoverStudioPath({ environment: {}, fileSystem, platform: "win32" });
			}).toThrowWithMessage(StudioNotFoundError, /LOCALAPPDATA is not set/);
		});

		it("should throw when LOCALAPPDATA is empty on Windows", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed();

			expect(() => {
				discoverStudioPath({
					environment: { LOCALAPPDATA: "" },
					fileSystem,
					platform: "win32",
				});
			}).toThrowWithMessage(StudioNotFoundError, /LOCALAPPDATA is not set/);
		});

		it("should return the macOS app-bundle executable when present", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({ [MACOS_EXE]: "binary" });

			expect(discoverStudioPath({ environment: {}, fileSystem, platform: "darwin" })).toBe(
				MACOS_EXE,
			);
		});

		it("should prefer RobloxStudio over RobloxStudioBeta when both exist on macOS", ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = seed({ [MACOS_BETA_EXE]: "old", [MACOS_EXE]: "binary" });

			expect(discoverStudioPath({ environment: {}, fileSystem, platform: "darwin" })).toBe(
				MACOS_EXE,
			);
		});

		it("should fall back to RobloxStudioBeta when only it exists on macOS", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({ [MACOS_BETA_EXE]: "binary" });

			expect(discoverStudioPath({ environment: {}, fileSystem, platform: "darwin" })).toBe(
				MACOS_BETA_EXE,
			);
		});

		it.for([
			{
				expected: `/studio-home${MACOS_BETA_EXE}`,
				files: { [`/studio-home${MACOS_BETA_EXE}`]: "own", [MACOS_EXE]: "shared" },
				title: "prefer the app in JEST_ROBLOX_STUDIO_HOME",
			},
			{
				expected: MACOS_EXE,
				files: { [MACOS_EXE]: "shared" },
				title: "use the shared app when JEST_ROBLOX_STUDIO_HOME has none",
			},
		])("should $title on macOS", ({ expected, files }, { expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed(files);

			expect(
				discoverStudioPath({
					environment: { JEST_ROBLOX_STUDIO_HOME: "/studio-home" },
					fileSystem,
					platform: "darwin",
				}),
			).toBe(expected);
		});

		it("should warn and use the shared app when JEST_ROBLOX_STUDIO_HOME is unreadable on macOS", ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = seed({ [MACOS_EXE]: "shared" });
			denyStat(fileSystem, {
				[`/studio-home${MACOS_BETA_EXE}`]: deniedError("stat beta"),
				[`/studio-home${MACOS_EXE}`]: deniedError("stat"),
			});
			const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
			const warning =
				"Warning: Skipped /studio-home/Applications/RobloxStudio.app/Contents/MacOS in the " +
				"search for Roblox Studio: EPERM: operation not permitted, ";

			expect(
				discoverStudioPath({
					environment: { JEST_ROBLOX_STUDIO_HOME: "/studio-home" },
					fileSystem,
					platform: "darwin",
				}),
			).toBe(MACOS_EXE);
			expect(stderr.mock.calls).toStrictEqual([
				[`${warning}stat\n`],
				[`${warning}stat beta\n`],
			]);
		});

		it("should throw a not-found error when Studio is absent on macOS", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed();

			expect(() => {
				return discoverStudioPath({ environment: {}, fileSystem, platform: "darwin" });
			}).toThrowWithMessage(StudioNotFoundError, /Roblox Studio not found/);
		});

		it.for([
			{ files: { [versionExe("version-abc")]: "binary" }, platform: "win32" },
			{ files: { [MACOS_EXE]: "binary" }, platform: "darwin" },
			{ files: {}, platform: "linux" },
		] as const)(
			"should find no Studio on $platform when discovery is off",
			({ files, platform }, { expect }) => {
				expect.assertions(1);

				const { fileSystem } = seed(files);

				expect(() => {
					return discoverStudioPath({
						environment: { ...WIN_ENV, JEST_ROBLOX_STUDIO_DISCOVERY: "off" },
						fileSystem,
						platform,
					});
				}).toThrowWithMessage(
					Error,
					/^Roblox Studio discovery is off \(JEST_ROBLOX_STUDIO_DISCOVERY=off\)\. Unset JEST_ROBLOX_STUDIO_DISCOVERY, or set studioPath/,
				);
			},
		);

		it("should keep the override when discovery is off", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({ "C:/custom/RobloxStudioBeta.exe": "binary" });

			expect(
				discoverStudioPath({
					environment: { JEST_ROBLOX_STUDIO_DISCOVERY: "off" },
					fileSystem,
					override: "C:/custom/RobloxStudioBeta.exe",
					platform: "win32",
				}),
			).toBe("C:/custom/RobloxStudioBeta.exe");
		});

		it.for(["on", ""])(
			"should discover when JEST_ROBLOX_STUDIO_DISCOVERY is %j",
			(value, { expect }) => {
				expect.assertions(1);

				const { fileSystem } = seed({ [MACOS_EXE]: "binary" });

				expect(
					discoverStudioPath({
						environment: { JEST_ROBLOX_STUDIO_DISCOVERY: value },
						fileSystem,
						platform: "darwin",
					}),
				).toBe(MACOS_EXE);
			},
		);

		it("should reject an unknown JEST_ROBLOX_STUDIO_DISCOVERY value", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({ [MACOS_EXE]: "binary" });

			expect(() => {
				return discoverStudioPath({
					environment: { JEST_ROBLOX_STUDIO_DISCOVERY: "false" },
					fileSystem,
					platform: "darwin",
				});
			}).toThrowWithMessage(Error, 'JEST_ROBLOX_STUDIO_DISCOVERY must be "on" or "off"');
		});

		it("should throw an unsupported-platform error on Linux", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			expect(() => {
				return discoverStudioPath({ environment: {}, fileSystem, platform: "linux" });
			}).toThrowWithMessage(
				StudioNotFoundError,
				'studio-cli backend has no Studio auto-discovery for platform "linux". ' +
					"Set studioPath to point at your Roblox Studio executable.",
			);
		});
	});

	describe(discoverEnvironmentStudioPath, () => {
		it("should prefer JEST_ROBLOX_STUDIO_PATH to the default install", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({
				"C:/custom/RobloxStudioBeta.exe": "binary",
				[versionExe("version-abc")]: "binary",
			});

			expect(
				discoverEnvironmentStudioPath({
					environment: {
						...WIN_ENV,
						JEST_ROBLOX_STUDIO_PATH: "C:/custom/RobloxStudioBeta.exe",
					},
					fileSystem,
					platform: "win32",
				}),
			).toBe("C:/custom/RobloxStudioBeta.exe");
		});

		it("should find the default install without it", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = seed({ [versionExe("version-abc")]: "binary" });

			expect(
				discoverEnvironmentStudioPath({
					environment: WIN_ENV,
					fileSystem,
					platform: "win32",
				}),
			).toBe(versionExe("version-abc"));
		});
	});

	describe(discoverUserDirectories, () => {
		it("should find the plugins and state folders under LOCALAPPDATA on Windows", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				discoverUserDirectories({ environment: WIN_ENV, platform: "win32" }),
			).toStrictEqual({
				plugins: "C:/Users/dev/AppData/Local/Roblox/Plugins",
				state: "C:/Users/dev/AppData/Local/jest-roblox",
			});
		});

		it("should find the plugins folder under Documents and state under Library/Caches on macOS", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				discoverUserDirectories({
					environment: {},
					homeDirectory: "/Users/dev",
					platform: "darwin",
				}),
			).toStrictEqual({
				plugins: "/Users/dev/Documents/Roblox/Plugins",
				state: "/Users/dev/Library/Caches/jest-roblox",
			});
		});

		it("should normalize a configured plugins folder on Windows", ({ expect }) => {
			expect.assertions(1);

			expect(
				discoverUserDirectories({
					environment: WIN_ENV,
					platform: "win32",
					pluginsDirectory: String.raw`d:\Studio\Plugins`,
				}),
			).toStrictEqual({
				plugins: "D:/Studio/Plugins",
				state: "C:/Users/dev/AppData/Local/jest-roblox",
			});
		});

		it("should prefer the pluginsDirectory setting over JEST_ROBLOX_PLUGINS_DIR", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				discoverUserDirectories({
					environment: { JEST_ROBLOX_PLUGINS_DIR: "/from/env" },
					homeDirectory: "/Users/dev",
					platform: "darwin",
					pluginsDirectory: "/from/config",
				})!.plugins,
			).toBe("/from/config");
		});

		it("should keep the plugins folder in the user home with JEST_ROBLOX_STUDIO_HOME on macOS", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(
				discoverUserDirectories({
					environment: { JEST_ROBLOX_STUDIO_HOME: "/Users/dev/studio-home" },
					homeDirectory: "/Users/dev",
					platform: "darwin",
				}),
			).toStrictEqual({
				plugins: "/Users/dev/Documents/Roblox/Plugins",
				state: "/Users/dev/Library/Caches/jest-roblox",
			});
		});

		it.for([
			{
				environment: { JEST_ROBLOX_PLUGINS_DIR: "~/Plugins" },
				homeDirectory: "/Users/dev",
				platform: "darwin",
			},
			{
				environment: { ...WIN_ENV, JEST_ROBLOX_PLUGINS_DIR: String.raw`Roblox\Plugins` },
				platform: "win32",
			},
			{ environment: { JEST_ROBLOX_PLUGINS_DIR: "Roblox/Plugins" }, platform: "linux" },
		] as const)(
			"should reject a relative JEST_ROBLOX_PLUGINS_DIR on $platform",
			(input, { expect }) => {
				expect.assertions(1);

				expect(() => discoverUserDirectories(input)).toThrowWithMessage(
					Error,
					"JEST_ROBLOX_PLUGINS_DIR must be an absolute path",
				);
			},
		);

		it.for([
			{ environment: {}, platform: "win32" },
			{ environment: { JEST_ROBLOX_STUDIO_HOME: "", LOCALAPPDATA: "" }, platform: "win32" },
			{ environment: WIN_ENV, platform: "linux" },
			{ environment: { JEST_ROBLOX_PLUGINS_DIR: "/plugins" }, platform: "linux" },
		] as const)(
			"should find no folders on $platform without a known location",
			(input, { expect }) => {
				expect.assertions(1);

				expect(discoverUserDirectories(input)).toBeUndefined();
			},
		);
	});

	describe(configuredStudioHome, () => {
		it("should reject a relative JEST_ROBLOX_STUDIO_HOME", ({ expect }) => {
			expect.assertions(1);

			expect(() => {
				return configuredStudioHome({
					environment: { JEST_ROBLOX_STUDIO_HOME: "studio-home" },
					platform: "darwin",
				});
			}).toThrowWithMessage(Error, "JEST_ROBLOX_STUDIO_HOME must be an absolute path");
		});

		it.for([
			{ home: "/studio-home", platform: "win32" },
			{ home: "studio-home", platform: "linux" },
		] as const)(
			"should reject JEST_ROBLOX_STUDIO_HOME=$home on $platform as macOS only",
			({ home, platform }, { expect }) => {
				expect.assertions(1);

				expect(() => {
					return configuredStudioHome({
						environment: { JEST_ROBLOX_STUDIO_HOME: home },
						platform,
					});
				}).toThrowWithMessage(Error, "JEST_ROBLOX_STUDIO_HOME is supported on macOS only.");
			},
		);
	});
});
