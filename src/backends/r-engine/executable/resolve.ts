import type { ChildProcessRunner } from "../../../process/child-process.ts";
import { createRengineLauncher } from "./process.ts";
import { readRengineVersion } from "./version.ts";

/** Which r-engine to run, and how old it may be. */
interface RengineRequest {
	/** The `rEnginePath` of the config. Default: `r-engine` on `PATH`. */
	configuredPath?: string | undefined;
	/** The oldest version to accept. Default: the minimum of the backend. */
	minimumVersion?: string;
}

/**
 * Finds the r-engine executable to run, and throws when it is absent or too
 * old.
 *
 * @param childProcess - Runs `r-engine --version`.
 * @param request - The path and the minimum version.
 * @returns The path to run.
 */
export function resolveRengine(
	childProcess: ChildProcessRunner,
	{ configuredPath = "r-engine", minimumVersion }: RengineRequest = {},
): string {
	const printed = createRengineLauncher(childProcess).readVersion(configuredPath);
	readRengineVersion({ minimumVersion, printed, rEnginePath: configuredPath });
	return configuredPath;
}
