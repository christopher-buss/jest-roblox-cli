import process from "node:process";

import type { CliOptions, ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { BackendKind } from "../interface.ts";
import { headlessStudioObstacle } from "../studio-mcp/availability.ts";
import { configuredStudioPath } from "../studio/discovery.ts";
import { BACKEND_CAPABILITIES } from "./capabilities.ts";

/** Reports whether Roblox Studio is installed on this machine. */
export type StudioInstalledCheck = (platform: NodeJS.Platform) => boolean;

export interface BackendSelectionRequest {
	readonly childProcess: ChildProcessRunner;
	readonly cli: Pick<CliOptions, "headed">;
	readonly config: Partial<Pick<ResolvedConfig, "experimentalVmParallel" | "studioPath">> &
		Pick<ResolvedConfig, "backend">;
	readonly environment?: NodeJS.ProcessEnv | undefined;
	readonly fileSystem: FileSystem;
	readonly isStudioInstalled: StudioInstalledCheck;
	readonly platform: NodeJS.Platform;
	readonly workspace: boolean;
}

export interface BackendSelection {
	readonly autoReason?: string;
	readonly kind: BackendKind;
}

export function selectBackend({
	childProcess,
	cli,
	config,
	environment = process.env,
	fileSystem,
	isStudioInstalled,
	platform,
	workspace,
}: BackendSelectionRequest): BackendSelection {
	const { backend, studioPath } = config;
	if (backend !== "auto") {
		return { kind: backend };
	}

	if (
		configuredStudioPath(studioPath, environment) === undefined &&
		!isStudioInstalled(platform)
	) {
		return { autoReason: "Studio not found", kind: "open-cloud" };
	}

	const obstacle =
		runObstacle({ cli, config, workspace }) ??
		headlessStudioObstacle({ childProcess, environment, fileSystem, platform, studioPath });
	return obstacle === undefined
		? { autoReason: "Headless Studio available", kind: "studio-mcp" }
		: { autoReason: `Studio installed; ${obstacle}`, kind: "studio-cli" };
}

function runObstacle({
	cli,
	config,
	workspace,
}: Pick<BackendSelectionRequest, "cli" | "config" | "workspace">): string | undefined {
	const { vmParallelRefusal, workspaceRefusal } = BACKEND_CAPABILITIES["studio-mcp"];
	return (
		(workspace ? workspaceRefusal : undefined) ??
		(config.experimentalVmParallel === undefined ? undefined : vmParallelRefusal) ??
		(cli.headed === true ? "--headed needs a Studio window" : undefined)
	);
}
