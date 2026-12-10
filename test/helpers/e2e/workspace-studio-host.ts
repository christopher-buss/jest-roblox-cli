import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import nodeProcess from "node:process";
import { assert } from "vitest";

import { hermeticEnvironment } from "#test/helpers/integration/cli-environment.ts";
import { runCli } from "#test/helpers/integration/helpers.ts";
import { createSandboxDirectory } from "#test/helpers/integration/sandbox-root.ts";

const OPEN_CLOUD_BACKEND_PATTERN = /^Backend: open-cloud \((.+)\)$/mu;
const WINDOWS_SESSION_ID_PATTERN = /^\d+$/u;

export function hostStudioEnvironment(): Record<string, string | undefined> {
	return Object.fromEntries(
		[...Object.keys(hermeticEnvironment()), "JEST_ROBLOX_STUDIO_HOME"].map((key) => [
			key,
			nodeProcess.env[key],
		]),
	);
}

export function isStudioOnHost(): boolean {
	if (isWindowsServiceSession()) {
		warnStudioSmokeSkipped("Windows session 0 has no interactive desktop for Studio.");
		return false;
	}

	const probe = discoverStudio();
	const openCloudReason = OPEN_CLOUD_BACKEND_PATTERN.exec(probe.stderr)?.[1];
	if (openCloudReason !== undefined) {
		warnStudioSmokeSkipped(openCloudReason);
		return false;
	}

	assert(
		probe.stderr.includes("Backend: studio-cli"),
		`Studio discovery failed: ${probe.stderr}`,
	);
	return true;
}

function warnStudioSmokeSkipped(reason: string): void {
	console.warn(`Skipping the Studio smoke test. ${reason}`);
	if ((nodeProcess.env["GITHUB_ACTIONS"] ?? "") !== "") {
		nodeProcess.stdout.write(`::warning title=Studio smoke test skipped::${reason}\n`);
	}
}

function discoverStudio(): ReturnType<typeof runCli> {
	const directory = createSandboxDirectory();
	try {
		mkdirSync(path.join(directory, "src"));
		writeFileSync(path.join(directory, "src", "probe.spec.luau"), "return {}\n");
		writeFileSync(
			path.join(directory, "jest.config.luau"),
			'return { luauRoots = { "src" }, placeFile = "game.rbxl", test = {} }\n',
		);
		return runCli(["--backend", "auto", "--experimental-vm-parallel", "999"], {
			cwd: directory,
			env: hostStudioEnvironment(),
		});
	} finally {
		rmSync(directory, { force: true, recursive: true });
	}
}

function isWindowsServiceSession(): boolean {
	if (nodeProcess.platform !== "win32") {
		return false;
	}

	const sessionId = execFileSync(
		"powershell.exe",
		[
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			"[Diagnostics.Process]::GetCurrentProcess().SessionId",
		],
		{ encoding: "utf-8", timeout: 60_000, windowsHide: true },
	).trim();
	assert(WINDOWS_SESSION_ID_PATTERN.test(sessionId), `Invalid Windows session ID: ${sessionId}`);
	return sessionId === "0";
}
