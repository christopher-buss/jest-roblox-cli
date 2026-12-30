import type { ChildProcessRunner } from "../../../process/child-process.ts";
import { createRengineLauncher } from "./process.ts";
import { readRengineVersion } from "./version.ts";

/**
 * Finds the r-engine executable to run, and throws when it is absent or too
 * old.
 *
 * @param childProcess - Runs `r-engine --version`.
 * @param configuredPath - The `rEnginePath` of the config. Default: `r-engine`
 *   on `PATH`.
 * @returns The path to run.
 */
export function resolveRengine(
	childProcess: ChildProcessRunner,
	configuredPath = "r-engine",
): string {
	const printed = createRengineLauncher(childProcess).readVersion(configuredPath);
	readRengineVersion({ printed, rEnginePath: configuredPath });
	return configuredPath;
}
