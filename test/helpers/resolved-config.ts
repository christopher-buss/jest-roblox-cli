import { DEFAULT_CONFIG, type ResolvedConfig } from "@isentinel/jest-roblox/api";

export function createResolvedConfig(overrides: Partial<ResolvedConfig> = {}): ResolvedConfig {
	return { ...structuredClone(DEFAULT_CONFIG), ...overrides };
}
