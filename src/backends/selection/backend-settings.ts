import { resolveCredentials } from "@isentinel/roblox-runner";
import type { RunnerCredentials } from "@isentinel/roblox-runner";

import process from "node:process";
import { doNothing } from "remeda";

import type { StudioHostMode } from "../../config/config-types.ts";
import { resolveWorkers, type WorkersConfig } from "../../config/options/workers-option.ts";
import type { CliOptions, ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type { BackendKind } from "../interface.ts";
import { discoverStudioPath, isStudioDiscoveryOn } from "../studio/discovery.ts";
import { StudioNotFoundError } from "../studio/not-found-error.ts";
import { type BackendSelection, type BackendSelectionRequest, selectBackend } from "./selection.ts";

const ENV_PREFIX = "JEST_";
const STUDIO_CLI = "studio-cli" satisfies BackendKind;
const STUDIO_MCP = "studio-mcp" satisfies BackendKind;

/** The resolved settings of one backend kind. */
export type BackendSettings =
	| OpenCloudBackendSettings
	| RengineBackendSettings
	| StudioBackendSettings
	| StudioCliBackendSettings
	| StudioMcpBackendSettings;

/** The config fields backend settings read. */
export type BackendConfigSource = Partial<ResolvedConfig> &
	Pick<ResolvedConfig, "backend" | "port">;

export interface BackendSettingsRequest extends BackendSelectionRequest {
	readonly cli: CliOptions;
	readonly config: BackendConfigSource;
}

/** What a run that uploads the place to Roblox needs. */
interface OpenCloudBackendSettings {
	/** The Open Cloud credentials the run uploads with. */
	readonly credentials: RunnerCredentials;
	/** The backend kind. */
	readonly kind: "open-cloud";
}

/** What a run on the local r-engine runtime needs. */
interface RengineBackendSettings {
	/** The backend kind. */
	readonly kind: "r-engine";
	/** Path of the r-engine executable. */
	readonly rEnginePath: string;
	/** The size and isolation of the worker pool. */
	readonly workers: Required<WorkersConfig>;
}

/** What a run through an open Studio plugin needs. */
interface StudioBackendSettings {
	/** The backend kind. */
	readonly kind: "studio";
	/** Port the result server listens on. */
	readonly port: number;
}

/** What a run that launches Studio from the command line needs. */
interface StudioCliBackendSettings {
	/** Whether Studio shows its window. */
	readonly headed: boolean | undefined;
	/** Whether Studio runs on a hidden desktop. */
	readonly hiddenDesktop: boolean | undefined;
	/** The backend kind. */
	readonly kind: "studio-cli";
	/** The Studio plugins directory, if not the default. */
	readonly pluginsDirectory: string | undefined;
	/** Whether the run may start Studio through `jest-roblox studio-host`. */
	readonly studioHost: StudioHostMode | undefined;
	/** Path of the Studio executable, if not discovered. */
	readonly studioPath: string | undefined;
}

/** What a run in Headless Studio places needs. */
interface StudioMcpBackendSettings {
	/** Whether `auto` selected the backend. */
	readonly isAutoSelected: boolean;
	/** The backend kind. */
	readonly kind: "studio-mcp";
	/** Path of the Studio executable, if not discovered. */
	readonly studioPath: string | undefined;
}

interface StudioDiscoverySeams {
	readonly discover?: (options: {
		readonly platform: NodeJS.Platform;
		readonly warn: () => void;
	}) => string;
	readonly isDiscoveryOn?: () => boolean;
}

export function isStudioDiscoverable(
	platform: NodeJS.Platform,
	{
		discover = discoverStudioPath,
		isDiscoveryOn = isStudioDiscoveryOn,
	}: StudioDiscoverySeams = {},
): boolean {
	if (!isDiscoveryOn()) {
		return false;
	}

	try {
		discover({ platform, warn: doNothing() });
		return true;
	} catch (err) {
		if (err instanceof StudioNotFoundError) {
			return false;
		}

		throw err;
	}
}

export function resolveBackendSettings(request: BackendSettingsRequest): BackendSettings {
	const { cli, config } = request;
	const { autoReason, kind } = selectNamedBackend(request);
	if (kind === "studio") {
		return { kind, port: config.port };
	}

	if (kind === STUDIO_CLI) {
		return studioCliSettings({ cli, config });
	}

	if (kind === STUDIO_MCP) {
		return {
			isAutoSelected: autoReason !== undefined,
			kind,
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

function studioCliSettings({
	cli,
	config,
}: Pick<BackendSettingsRequest, "cli" | "config">): StudioCliBackendSettings {
	return {
		headed: cli.headed,
		hiddenDesktop: config.hiddenDesktop,
		kind: STUDIO_CLI,
		pluginsDirectory: config.pluginsDirectory,
		studioHost: config.studioHost,
		studioPath: config.studioPath,
	};
}

function selectNamedBackend(request: BackendSettingsRequest): BackendSelection {
	const selection = selectBackend(request);
	if (selection.autoReason !== undefined) {
		process.stderr.write(`Backend: ${selection.kind} (${selection.autoReason})\n`);
	}

	return selection;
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
