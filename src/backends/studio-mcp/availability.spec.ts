import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import process from "node:process";
import { describe, it, vi } from "vitest";

import type { FileSystem } from "../../file-system/file-system.ts";
import type { HeadlessStudioMachine } from "./availability.ts";
import { headlessStudioObstacle } from "./availability.ts";

type Exec = (command: string, args: ReadonlyArray<string>, options: object) => string;

type Platform = "darwin" | "win32";

const PLATFORMS = ["win32", "darwin"] as const;
const EXECUTABLES = {
	darwin: "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio",
	win32: "/roblox/version-1/RobloxStudioBeta.exe",
};
const CHANNEL_COMMANDS = {
	darwin: ["/usr/bin/defaults", "read", "com.roblox.RobloxStudioChannel", "www.roblox.com"],
	win32: [
		"reg.exe",
		"query",
		String.raw`HKCU\SOFTWARE\ROBLOX Corporation\Environments\RobloxStudio\Channel`,
		"/v",
		"www.roblox.com",
	],
};
const VERSION_COMMANDS = {
	darwin: [
		"/usr/bin/defaults",
		"read",
		"/Applications/RobloxStudio.app/Contents/Info",
		"CFBundleShortVersionString",
	],
	win32: [
		"powershell.exe",
		"-NoProfile",
		"-NonInteractive",
		"-Command",
		"(Get-Item -LiteralPath $env:JEST_ROBLOX_VERSION_EXECUTABLE).VersionInfo.FileVersion",
	],
};
const COMMAND_OPTIONS = {
	encoding: "utf8",
	stdio: ["ignore", "pipe", "ignore"],
	timeout: 30_000,
	windowsHide: true,
};
const NO_CHANNEL = "no stored Studio channel found, zheadlessdaemon needed";
const NO_VERSION = "cannot read the Studio version, 0.752.400.7521754 or later needed";

function printedChannel(platform: Platform, channel: string): string {
	return platform === "win32"
		? [
				"",
				String.raw`HKEY_CURRENT_USER\SOFTWARE\ROBLOX Corporation\Environments\RobloxStudio\Channel`,
				`    www.roblox.com    REG_SZ    ${channel}`,
				"",
				"",
			].join("\r\n")
		: `${channel}\n`;
}

function printedVersion(platform: Platform, version: string): string {
	return platform === "win32" ? `${version.replaceAll(".", ", ")}\r\n` : `${version}\n`;
}

function onEachPlatform<T>(values: ReadonlyArray<T>): Array<readonly [Platform, T]> {
	return PLATFORMS.flatMap((platform) => values.map((value) => [platform, value] as const));
}

function machineOf(
	platform: Platform,
	{
		channel = printedChannel(platform, "zheadlessdaemon"),
		environment = {},
		studioPath = EXECUTABLES[platform],
		version = printedVersion(platform, "0.752.400.7521754"),
	}: {
		channel?: Error | string;
		environment?: NodeJS.ProcessEnv;
		studioPath?: string;
		version?: Error | string;
	} = {},
) {
	const { fileSystem } = createMemoryFileSystem({ [EXECUTABLES[platform]]: "studio" });
	const execFileSync = vi.fn<Exec>((command, args) => {
		const isChannel = [command, ...args].join(" ") === CHANNEL_COMMANDS[platform].join(" ");
		const output = isChannel ? channel : version;
		if (output instanceof Error) {
			throw output;
		}

		return output;
	});
	const machine = {
		childProcess: fromAny({ execFileSync }),
		environment,
		fileSystem,
		platform,
		studioPath,
	} satisfies HeadlessStudioMachine;
	return {
		commands: () => {
			return execFileSync.mock.calls.map(([command, args]) => {
				return [command, ...args];
			});
		},
		execFileSync,
		machine,
	};
}

function denyBetaExecutable(fileSystem: FileSystem): FileSystem {
	return {
		...fileSystem,
		statSync: fromAny((file: string) => {
			if (file.endsWith("RobloxStudioBeta")) {
				throw new Error("EPERM");
			}

			return fileSystem.statSync(file, { throwIfNoEntry: false });
		}),
	};
}

describe(headlessStudioObstacle, () => {
	it.for(PLATFORMS)(
		"should read the channel, then the version of the configured Studio, on %s",
		(platform, { expect }) => {
			expect.assertions(2);

			const { commands, machine } = machineOf(platform);

			expect(headlessStudioObstacle(machine)).toBeUndefined();
			expect(commands()).toStrictEqual([
				CHANNEL_COMMANDS[platform],
				VERSION_COMMANDS[platform],
			]);
		},
	);

	it("should run hidden, time-limited commands and pass the path in the environment", ({
		expect,
	}) => {
		expect.assertions(1);

		const environment = { PATH: "/bin" };
		const { execFileSync, machine } = machineOf("win32", { environment });
		headlessStudioObstacle(machine);

		expect(execFileSync.mock.calls.map((call) => call[2])).toStrictEqual([
			{ ...COMMAND_OPTIONS, env: environment },
			{
				...COMMAND_OPTIONS,
				env: { ...environment, JEST_ROBLOX_VERSION_EXECUTABLE: EXECUTABLES.win32 },
			},
		]);
	});

	it("should read the version of the Studio that the environment names", ({ expect }) => {
		expect.assertions(1);

		const { execFileSync, machine } = machineOf("win32", {
			environment: { JEST_ROBLOX_STUDIO_PATH: EXECUTABLES.win32 },
		});
		headlessStudioObstacle({ ...machine, studioPath: undefined });

		expect(execFileSync.mock.lastCall![2]).toHaveProperty(
			"env.JEST_ROBLOX_VERSION_EXECUTABLE",
			EXECUTABLES.win32,
		);
	});

	it("should discover the Studio when no path is configured, and print no warning", ({
		expect,
	}) => {
		expect.assertions(3);

		const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
		const { commands, machine } = machineOf("darwin");

		expect(
			headlessStudioObstacle({
				...machine,
				fileSystem: denyBetaExecutable(machine.fileSystem),
				studioPath: undefined,
			}),
		).toBeUndefined();
		expect(commands()).toContainEqual(VERSION_COMMANDS.darwin);
		expect(stderr).not.toHaveBeenCalled();
	});

	it.for(PLATFORMS)(
		"should start no command while JEST_ROBLOX_STUDIO_HOME is set on %s",
		(platform, { expect }) => {
			expect.assertions(2);

			const { commands, machine } = machineOf(platform, {
				environment: { JEST_ROBLOX_STUDIO_HOME: "/studio-home" },
			});

			expect(headlessStudioObstacle(machine)).toBe("JEST_ROBLOX_STUDIO_HOME is set");
			expect(commands()).toStrictEqual([]);
		},
	);

	it.for(PLATFORMS)(
		"should count an empty Studio home as unset on %s",
		(platform, { expect }) => {
			expect.assertions(1);

			const { machine } = machineOf(platform, {
				environment: { JEST_ROBLOX_STUDIO_HOME: "" },
			});

			expect(headlessStudioObstacle(machine)).toBeUndefined();
		},
	);

	it.for(
		onEachPlatform([
			"zfixedupdateinputtest0020control",
			"zheadlessdaemon2",
			"zheadlessdaemon x",
		]),
	)(
		"should name another channel and read no version: %s %s",
		([platform, channel], { expect }) => {
			expect.assertions(2);

			const { commands, machine } = machineOf(platform, {
				channel: printedChannel(platform, channel),
			});

			expect(headlessStudioObstacle(machine)).toBe(
				`Studio channel is ${channel}, not zheadlessdaemon`,
			);
			expect(commands()).toStrictEqual([CHANNEL_COMMANDS[platform]]);
		},
	);

	it.for(onEachPlatform([new Error("Command failed"), "", "\n"]))(
		"should report no channel on %s when the command gives %j",
		([platform, channel], { expect }) => {
			expect.assertions(1);

			expect(headlessStudioObstacle(machineOf(platform, { channel }).machine)).toBe(
				NO_CHANNEL,
			);
		},
	);

	it("should start no command on a platform without Studio", ({ expect }) => {
		expect.assertions(2);

		const { commands, machine } = machineOf("win32");

		expect(headlessStudioObstacle({ ...machine, platform: "linux" })).toBe(NO_CHANNEL);
		expect(commands()).toStrictEqual([]);
	});

	it.for(
		onEachPlatform([
			"0.752.400.7521754",
			"0.752.400.7521760",
			"0.752.1000.1",
			"0.1000.0.0",
			"1.0.0.0",
		]),
	)("should accept on %s version %s", ([platform, version], { expect }) => {
		expect.assertions(1);

		const { machine } = machineOf(platform, { version: printedVersion(platform, version) });

		expect(headlessStudioObstacle(machine)).toBeUndefined();
	});

	it.for(
		onEachPlatform(["0.752.400.7521753", "0.752.99.9999999", "0.751.0.7511598", "0.99.900.1"]),
	)("should refuse on %s version %s", ([platform, version], { expect }) => {
		expect.assertions(1);

		const { machine } = machineOf(platform, { version: printedVersion(platform, version) });

		expect(headlessStudioObstacle(machine)).toBe(
			`Studio version is ${version}, 0.752.400.7521754 or later needed`,
		);
	});

	it.for(
		onEachPlatform([
			new Error("spawnSync ETIMEDOUT"),
			"",
			"0.752.400",
			"0.752.400.7521754.1",
			"v0.752.400.7521754",
			"0.752.400.7521754 beta",
		]),
	)(
		"should report no version on %s when the command gives %j",
		([platform, version], { expect }) => {
			expect.assertions(1);

			expect(headlessStudioObstacle(machineOf(platform, { version }).machine)).toBe(
				NO_VERSION,
			);
		},
	);

	it.for(PLATFORMS)(
		"should report no version when the configured Studio does not exist on %s",
		(platform, { expect }) => {
			expect.assertions(2);

			const { commands, machine } = machineOf(platform, { studioPath: "/missing/Studio" });

			expect(headlessStudioObstacle(machine)).toBe(NO_VERSION);
			expect(commands()).toStrictEqual([CHANNEL_COMMANDS[platform]]);
		},
	);

	it("should report no version for a macOS executable outside an app bundle", ({ expect }) => {
		expect.assertions(2);

		const { commands, machine } = machineOf("darwin");
		const { fileSystem } = createMemoryFileSystem({ "/bin/RobloxStudio": "studio" });

		expect(
			headlessStudioObstacle({ ...machine, fileSystem, studioPath: "/bin/RobloxStudio" }),
		).toBe(NO_VERSION);
		expect(commands()).toStrictEqual([CHANNEL_COMMANDS.darwin]);
	});
});
