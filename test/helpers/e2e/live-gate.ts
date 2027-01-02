import type { QuotaLockoutStore } from "@isentinel/roblox-runner";
import { liveQuotaLockout as createLiveQuotaLockout } from "@isentinel/roblox-runner/testing/unit";

import fs from "node:fs";
import os from "node:os";
import process from "node:process";
import type { TestContext } from "vitest";

const IS_LIVE = process.env["JEST_ROBLOX_LIVE"] === "1";

export interface LiveCredentials {
	apiKey: string;
	placeId: string;
	universeId: string;
}

export function skipUnlessLive({ skip }: Pick<TestContext, "skip">): void {
	if (IS_LIVE) {
		return;
	}

	process.stderr.write("Skip reason: set JEST_ROBLOX_LIVE=1 to run the live tests\n");
	skip();
}

export function liveCredentials(): LiveCredentials | undefined {
	const apiKey = readWithFallback("ROBLOX_E2E_OPEN_CLOUD_API_KEY", "ROBLOX_OPEN_CLOUD_API_KEY");
	const universeId = readWithFallback("ROBLOX_E2E_UNIVERSE_ID", "ROBLOX_UNIVERSE_ID");
	const placeId = readWithFallback("ROBLOX_E2E_PLACE_ID", "ROBLOX_PLACE_ID");
	if (!IS_LIVE || apiKey === "" || universeId === "" || placeId === "") {
		return undefined;
	}

	return { apiKey, placeId, universeId };
}

export function liveQuotaLockout(): QuotaLockoutStore {
	return createLiveQuotaLockout(fs, os.tmpdir());
}

export function liveEnvironment(): Record<string, string | undefined> {
	const credentials = liveCredentials();
	return {
		JEST_ROBLOX_LIVE: process.env["JEST_ROBLOX_LIVE"],
		JEST_ROBLOX_OPEN_CLOUD_API_KEY: undefined,
		JEST_ROBLOX_PLACE_ID: undefined,
		JEST_ROBLOX_QUOTA_STATE_DIR: liveQuotaLockout().directory,
		JEST_ROBLOX_UNIVERSE_ID: undefined,
		ROBLOX_OPEN_CLOUD_API_KEY: credentials?.apiKey,
		ROBLOX_PLACE_ID: credentials?.placeId,
		ROBLOX_UNIVERSE_ID: credentials?.universeId,
	};
}

function readWithFallback(name: string, fallback: string): string {
	const value = process.env[name] ?? "";
	return value === "" ? (process.env[fallback] ?? "") : value;
}
