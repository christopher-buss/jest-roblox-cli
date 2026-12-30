import { PLACE_MISMATCH } from "#src/upload/place-identity-guard.ts";

/**
 * Writes a refusal as the place identity guard writes it, so a fake task that
 * stands in for a guarded one speaks the format rather than respelling it.
 *
 * @param bootedVersion - The version the task found itself running.
 * @returns The task output a refusing task returns.
 */
export function formatPlaceMismatch(bootedVersion: number): string {
	return `${PLACE_MISMATCH}:${String(bootedVersion)}`;
}
