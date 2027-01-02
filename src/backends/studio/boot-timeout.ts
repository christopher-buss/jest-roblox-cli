export const BOOT_TIMEOUT_ENV = "JEST_ROBLOX_STUDIO_BOOT_TIMEOUT";

const DEFAULT_BOOT_TIMEOUT_MS = 45_000;

export function resolveBootTimeout(environment: NodeJS.ProcessEnv): number {
	const raw = environment[BOOT_TIMEOUT_ENV];
	if (raw === undefined || raw === "") {
		return DEFAULT_BOOT_TIMEOUT_MS;
	}

	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed <= 0) {
		throw new Error(
			`${BOOT_TIMEOUT_ENV} must be a positive integer of milliseconds, got "${raw}".`,
		);
	}

	return parsed;
}
