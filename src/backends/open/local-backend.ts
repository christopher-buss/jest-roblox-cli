import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { Backend } from "../dispatch-request.ts";
import type { BackendOf, DispatchBase } from "../interface.ts";
import type { BackendSettings } from "../selection/backend-settings.ts";

/** The seams a local backend runs through. */
export interface LocalBackendDependencies {
	/** Runs the backend's subprocess commands. */
	readonly childProcess: ChildProcessRunner;
	/** Reads the available physical CPU core count. */
	readonly countPhysicalCores: () => number;
	/** File system the backend reads and writes. */
	readonly fileSystem: FileSystem;
}

/** Builds the lute or r-engine backend from its settings. */
export type LocalBackendLoader = typeof importLocalBackendAsync;

/** The backends that run on this machine without Studio. */
type LocalBackendKind = "r-engine";

/**
 * Imports and builds the r-engine backend.
 *
 * @param settings - The resolved r-engine settings.
 * @param dependencies - The seams the backend runs through.
 * @returns The r-engine backend.
 */
export async function importLocalBackendAsync(
	settings: Extract<BackendSettings, { kind: "r-engine" }>,
	dependencies: LocalBackendDependencies,
): Promise<BackendOf<"r-engine", DispatchBase>>;
export async function importLocalBackendAsync(
	settings: Extract<BackendSettings, { kind: LocalBackendKind }>,
	{ childProcess, countPhysicalCores, fileSystem }: LocalBackendDependencies,
): Promise<Backend> {
	const { RengineBackend } = await import("../r-engine/r-engine.ts");
	const { createRengineLauncher } = await import("../r-engine/executable/process.ts");
	return new RengineBackend({
		countPhysicalCores,
		fileSystem,
		launcher: createRengineLauncher(childProcess),
		rEnginePath: settings.rEnginePath,
		workers: settings.workers,
	});
}
