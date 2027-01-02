import assert from "node:assert/strict";
import { doNothing, zip } from "remeda";

import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import {
	configuredStudioPath,
	discoverStudioPath,
	hasStudioHome,
	STUDIO_HOME_ENV,
} from "../studio/discovery.ts";
import { findAppBundle } from "../studio/hidden/macos-hidden.ts";

export const MINIMUM_BUILD = "0.752.400.7521754";

const HEADLESS_CHANNEL = "zheadlessdaemon";
const CHANNEL_HOST = "www.roblox.com";
const WINDOWS_CHANNEL_KEY =
	"HKCU\\SOFTWARE\\ROBLOX Corporation\\Environments\\RobloxStudio\\Channel";
const MACOS_CHANNEL_DOMAIN = "com.roblox.RobloxStudioChannel";
const MACOS_DEFAULTS = "/usr/bin/defaults";
const EXECUTABLE_ENV = "JEST_ROBLOX_VERSION_EXECUTABLE";
const COMMAND_TIMEOUT_MS = 30_000;

const REGISTRY_VALUE = /REG_SZ +(?<channel>\S.*)/u;
const VERSION_PATTERN = /^\d+(?:(?:\.|, ?)\d+){3}$/u;
const VERSION_SEPARATOR = /[,.]/u;

export interface HeadlessStudioMachine {
	readonly childProcess: Pick<ChildProcessRunner, "execFileSync">;
	readonly environment: NodeJS.ProcessEnv;
	readonly fileSystem: FileSystem;
	readonly platform: NodeJS.Platform;
	readonly studioPath: string | undefined;
}

export function headlessStudioObstacle(machine: HeadlessStudioMachine): string | undefined {
	if (hasStudioHome(machine.environment)) {
		return `${STUDIO_HOME_ENV} is set`;
	}

	const channel = valueOrUndefined(() => readChannel(machine));
	if (channel !== HEADLESS_CHANNEL) {
		return channel === undefined
			? `no stored Studio channel found, ${HEADLESS_CHANNEL} needed`
			: `Studio channel is ${channel}, not ${HEADLESS_CHANNEL}`;
	}

	const version = valueOrUndefined(() => parseVersion(readVersion(machine)));
	if (version === undefined) {
		return `cannot read the Studio version, ${MINIMUM_BUILD} or later needed`;
	}

	return isAtLeast(version, MINIMUM_BUILD.split(".").map(Number))
		? undefined
		: `Studio version is ${version.join(".")}, ${MINIMUM_BUILD} or later needed`;
}

function valueOrUndefined<T>(read: () => T): T | undefined {
	try {
		return read();
	} catch {
		return undefined;
	}
}

function run(
	{ childProcess, environment }: HeadlessStudioMachine,
	[command, ...args]: readonly [string, ...Array<string>],
): string {
	return childProcess.execFileSync(command, args, {
		encoding: "utf8",
		env: environment,
		stdio: ["ignore", "pipe", "ignore"],
		timeout: COMMAND_TIMEOUT_MS,
		windowsHide: true,
	});
}

function readChannel(machine: HeadlessStudioMachine): string | undefined {
	if (machine.platform === "win32") {
		const output = run(machine, ["reg.exe", "query", WINDOWS_CHANNEL_KEY, "/v", CHANNEL_HOST]);
		return REGISTRY_VALUE.exec(output)?.groups?.["channel"];
	}

	if (machine.platform === "darwin") {
		const output = run(machine, [MACOS_DEFAULTS, "read", MACOS_CHANNEL_DOMAIN, CHANNEL_HOST]);
		const channel = output.trim();
		return channel === "" ? undefined : channel;
	}

	return undefined;
}

function readVersion(machine: HeadlessStudioMachine): string {
	const { environment, fileSystem, platform, studioPath } = machine;
	const executable = discoverStudioPath({
		environment,
		fileSystem,
		override: configuredStudioPath(studioPath, environment),
		platform,
		warn: doNothing(),
	});
	if (platform === "darwin") {
		const bundle = findAppBundle(executable);
		assert(bundle !== undefined);
		return run(machine, [
			MACOS_DEFAULTS,
			"read",
			`${bundle}/Contents/Info`,
			"CFBundleShortVersionString",
		]);
	}

	return run({ ...machine, environment: { ...environment, [EXECUTABLE_ENV]: executable } }, [
		"powershell.exe",
		"-NoProfile",
		"-NonInteractive",
		"-Command",
		`(Get-Item -LiteralPath $env:${EXECUTABLE_ENV}).VersionInfo.FileVersion`,
	]);
}

function parseVersion(output: string): Array<number> | undefined {
	const version = output.trim();
	return VERSION_PATTERN.test(version) ? version.split(VERSION_SEPARATOR).map(Number) : undefined;
}

function isAtLeast(version: ReadonlyArray<number>, minimum: ReadonlyArray<number>): boolean {
	const difference = zip(version, minimum)
		.map(([part, required]) => part - required)
		.find((delta) => delta !== 0);
	return (difference ?? 0) >= 0;
}
