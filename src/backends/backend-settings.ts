import { resolveCredentials } from "@isentinel/roblox-runner";
import type { RunnerCredentials } from "@isentinel/roblox-runner";

import process from "node:process";

import type { CliOptions, ResolvedConfig } from "../config/resolved-config.ts";
import { resolveWorkers, type WorkersConfig } from "../config/workers-option.ts";
import type { BackendKind } from "./interface.ts";
import {
	configuredStudioPath,
	discoverStudioPath,
	isStudioDiscoveryOn,
} from "./studio/discovery.ts";

const ENV_PREFIX = "JEST_";

/** Reports whether Roblox Studio is installed on this machine. */
export type StudioInstalledCheck = () => boolean;

export type BackendSettings =
	| OpenCloudBackendSettings
	| RengineBackendSettings
	| StudioBackendSettings
	| StudioCliBackendSettings;

/** The config fields backend settings read. */
export type BackendConfigSource = Partial<ResolvedConfig> &
	Pick<ResolvedConfig, "backend" | "port">;

export interface BackendSettingsRequest {
	readonly cli: CliOptions;
	readonly config: BackendConfigSource;
	readonly isStudioInstalled: StudioInstalledCheck;
}

interface OpenCloudBackendSettings {
	readonly credentials: RunnerCredentials;
	readonly kind: "open-cloud";
}

interface RengineBackendSettings {
	readonly kind: "r-engine";
	readonly rEnginePath: string;
	readonly workers: Required<WorkersConfig>;
}

interface StudioBackendSettings {
	readonly kind: "studio";
	readonly port: number;
}

interface StudioCliBackendSettings {
	readonly headed: boolean | undefined;
	readonly hiddenDesktop: boolean | undefined;
	readonly kind: "studio-cli";
	readonly pluginsDirectory: string | undefined;
	readonly studioPath: string | undefined;
}

export function isStudioDiscoverable(
	discover: () => string = discoverStudioPath,
	isDiscoveryOn: () => boolean = isStudioDiscoveryOn,
): boolean {
	if (!isDiscoveryOn()) {
		return false;
	}

	try {
		discover();
		return true;
	} catch {
		return false;
	}
}

export function resolveBackendSettings({
	cli,
	config,
	isStudioInstalled,
}: BackendSettingsRequest): BackendSettings {
	const kind = resolveAutoBackend(config, isStudioInstalled);
	if (kind === "studio") {
		return { kind, port: config.port };
	}

	if (kind === "studio-cli") {
		return {
			headed: cli.headed,
			hiddenDesktop: config.hiddenDesktop,
			kind,
			pluginsDirectory: config.pluginsDirectory,
			studioPath: config.studioPath,
		};
	}

	if (kind === "r-engine") {
		return rengineSettings({ cli, config });
	}

	return { credentials: resolveOpenCloudCredentials(cli, config), kind };
}

function rengineSettings({
	cli,
	config,
}: Pick<BackendSettingsRequest, "cli" | "config">): RengineBackendSettings {
	return {
		kind: "r-engine",
		rEnginePath: config.rEnginePath ?? "r-engine",
		workers: resolveWorkers(cli, config.workers),
	};
}

function resolveAutoBackend(
	{ backend, studioPath }: Pick<BackendConfigSource, "backend" | "studioPath">,
	isStudioInstalled: StudioInstalledCheck,
): BackendKind {
	if (backend !== "auto") {
		return backend;
	}

	if (configuredStudioPath(studioPath) !== undefined || isStudioInstalled()) {
		process.stderr.write("Backend: studio-cli (Studio installed)\n");
		return "studio-cli";
	}

	process.stderr.write("Backend: open-cloud (Studio not found)\n");
	return "open-cloud";
}

function resolveOpenCloudCredentials(
	cli: CliOptions,
	config: BackendConfigSource,
): RunnerCredentials {
	return resolveCredentials({
		defaults: { placeId: config.placeId, universeId: config.universeId },
		envPrefix: ENV_PREFIX,
		overrides: { apiKey: cli.apiKey, placeId: cli.placeId, universeId: cli.universeId },
	});
}
