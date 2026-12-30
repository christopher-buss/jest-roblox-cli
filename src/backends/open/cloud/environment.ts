import type { OcaleRunnerOptions } from "@isentinel/roblox-runner";

import os from "node:os";
import path from "node:path";
import process from "node:process";

import { nodeFileSystem } from "../../../file-system/file-system.ts";
import { isGameOutputFlushMarker } from "../../../protocol/game-output.ts";

const BASE_URL_ENV = "JEST_ROBLOX_OPEN_CLOUD_BASE_URL";
const MAX_RETRIES_ENV = "JEST_ROBLOX_OCALE_MAX_RETRIES";
const QUOTA_STATE_DIR_ENV = "JEST_ROBLOX_QUOTA_STATE_DIR";

export function resolveOpenCloudBaseUrl(): string | undefined {
	const override = process.env[BASE_URL_ENV]?.trim();
	if (override === undefined || override === "") {
		return undefined;
	}

	let end = override.length;
	while (override.charAt(end - 1) === "/") {
		end -= 1;
	}

	return override.slice(0, end);
}

export function resolveRunnerOptions(): OcaleRunnerOptions {
	const baseUrl = resolveOpenCloudBaseUrl();
	const maxRetries = resolveOcaleMaxRetries();
	return {
		baseUrl,
		maxRetries,
		omitLogMessage: isGameOutputFlushMarker,
		quotaLockout: { directory: resolveQuotaStateDirectory(), fileSystem: nodeFileSystem },
	};
}

function resolveQuotaStateDirectory(): string {
	const override = process.env[QUOTA_STATE_DIR_ENV]?.trim();
	return override === undefined || override === ""
		? path.join(os.tmpdir(), "jest-roblox", "quota")
		: path.resolve(override);
}

function resolveOcaleMaxRetries(): number | undefined {
	const raw = process.env[MAX_RETRIES_ENV]?.trim();
	if (raw === "") {
		return undefined;
	}

	const parsed = Number(raw);
	return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}
