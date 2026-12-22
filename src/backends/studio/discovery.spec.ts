import type { MemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { describe, it, vi } from "vitest";

import {
	discoverEnvironmentStudioPath,
	discoverStudioPath,
	discoverUserDirectories,
} from "./discovery.ts";

const WIN_ENV = { LOCALAPPDATA: "C:/Users/dev/AppData/Local" };
const MACOS_EXE = "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio";
const MACOS_BETA_EXE = "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudioBeta";

function seed(files: Record<string, string> = {}): MemoryFileSystem {
	return createMemoryFileSystem(files);
}

function versionExe(version: string): string {
	return `C:/Users/dev/AppData/Local/Roblox/Versions/${version}/RobloxStudioBeta.exe`;
}

describe(discoverStudioPath, () => {
	it("should return the override when the file exists", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = seed({ "C:/custom/RobloxStudioBeta.exe": "binary" });

		expect(discoverStudioPath({ fileSystem, override: "C:/custom/RobloxStudioBeta.exe" })).toBe(
			"C:/custom/RobloxStudioBeta.exe",
		);
	});

	it("should throw a clear error when the override does not exist", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = seed();

		expect(() => {
			return discoverStudioPath({ fileSystem, override: "C:/missing/RobloxStudioBeta.exe" });
		}).toThrow(/studioPath override: C:\/missing\/RobloxStudioBeta\.exe/);
	});

	it("should throw when the override points at a directory, not a file", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = seed({ "C:/studio-dir/placeholder": "x" });

		expect(() => discoverStudioPath({ fileSystem, override: "C:/studio-dir" })).toThrow(
			/studioPath override is not a file/,
		);
	});

	it("should find RobloxStudioBeta.exe under the Windows Versions directory", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = seed({ [versionExe("version-abc")]: "binary" });

		expect(discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" })).toBe(
			versionExe("version-abc"),
		);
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

		expect(discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" })).toBe(
			versionExe("version-2"),
		);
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

		expect(discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" })).toBe(
			versionExe("version-1"),
		);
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

		expect(discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" })).toBe(
			versionExe("version-real"),
		);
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
		}).toThrow(/Roblox Studio not found/);
	});

	it("should throw a not-found error when the Versions directory is absent", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = seed();

		expect(() => {
			return discoverStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" });
		}).toThrow(
			new Error(
				"Roblox Studio not found. Install Roblox Studio, or set studioPath " +
					"(config key, --studioPath, or JEST_ROBLOX_STUDIO_PATH).",
			),
		);
	});

	it("should throw when LOCALAPPDATA is not set on Windows", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = seed();

		expect(() => {
			return discoverStudioPath({ environment: {}, fileSystem, platform: "win32" });
		}).toThrow(/LOCALAPPDATA is not set/);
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
		}).toThrow(/LOCALAPPDATA is not set/);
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

	it("should throw a not-found error when Studio is absent on macOS", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = seed();

		expect(() => {
			return discoverStudioPath({ environment: {}, fileSystem, platform: "darwin" });
		}).toThrow(/Roblox Studio not found/);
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
		}).toThrow(
			new Error(
				'studio-cli backend has no Studio auto-discovery for platform "linux". ' +
					"Set studioPath to point at your Roblox Studio executable.",
			),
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
			discoverEnvironmentStudioPath({ environment: WIN_ENV, fileSystem, platform: "win32" }),
		).toBe(versionExe("version-abc"));
	});
});

describe(discoverUserDirectories, () => {
	it("should find the plugins and state folders under LOCALAPPDATA on Windows", ({ expect }) => {
		expect.assertions(1);

		expect(discoverUserDirectories({ environment: WIN_ENV, platform: "win32" })).toStrictEqual({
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

	it("should prefer the pluginsDirectory setting over JEST_ROBLOX_PLUGINS_DIR", ({ expect }) => {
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

	it("should find the plugins folder under JEST_ROBLOX_STUDIO_HOME on macOS", ({ expect }) => {
		expect.assertions(1);

		expect(
			discoverUserDirectories({
				environment: { JEST_ROBLOX_STUDIO_HOME: "/Users/dev/studio-home" },
				homeDirectory: "/Users/dev",
				platform: "darwin",
			}),
		).toStrictEqual({
			plugins: "/Users/dev/studio-home/Documents/Roblox/Plugins",
			state: "/Users/dev/Library/Caches/jest-roblox",
		});
	});

	it("should prefer JEST_ROBLOX_PLUGINS_DIR over JEST_ROBLOX_STUDIO_HOME", ({ expect }) => {
		expect.assertions(1);

		expect(
			discoverUserDirectories({
				environment: {
					JEST_ROBLOX_PLUGINS_DIR: "/from/env",
					JEST_ROBLOX_STUDIO_HOME: "/Users/dev/studio-home",
				},
				homeDirectory: "/Users/dev",
				platform: "darwin",
			})!.plugins,
		).toBe("/from/env");
	});

	it("should prefer the pluginsDirectory setting over JEST_ROBLOX_STUDIO_HOME", ({ expect }) => {
		expect.assertions(1);

		expect(
			discoverUserDirectories({
				environment: { JEST_ROBLOX_STUDIO_HOME: "/Users/dev/studio-home" },
				homeDirectory: "/Users/dev",
				platform: "darwin",
				pluginsDirectory: "/from/config",
			})!.plugins,
		).toBe("/from/config");
	});

	it("should reject a relative JEST_ROBLOX_STUDIO_HOME", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			return discoverUserDirectories({
				environment: { JEST_ROBLOX_STUDIO_HOME: "studio-home" },
				homeDirectory: "/Users/dev",
				platform: "darwin",
			});
		}).toThrowWithMessage(Error, "JEST_ROBLOX_STUDIO_HOME must be an absolute path");
	});

	it.for(["win32", "linux"] as const)(
		"should reject JEST_ROBLOX_STUDIO_HOME on %s",
		(platform, { expect }) => {
			expect.assertions(1);

			expect(() => {
				return discoverUserDirectories({
					environment: { ...WIN_ENV, JEST_ROBLOX_STUDIO_HOME: "/studio-home" },
					platform,
				});
			}).toThrowWithMessage(Error, "JEST_ROBLOX_STUDIO_HOME is supported on macOS only.");
		},
	);

	it("should reject a relative JEST_ROBLOX_STUDIO_HOME on linux as macOS only", ({ expect }) => {
		expect.assertions(1);

		expect(() => {
			return discoverUserDirectories({
				environment: { ...WIN_ENV, JEST_ROBLOX_STUDIO_HOME: "studio-home" },
				platform: "linux",
			});
		}).toThrowWithMessage(Error, "JEST_ROBLOX_STUDIO_HOME is supported on macOS only.");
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
