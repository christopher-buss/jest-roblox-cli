import { INFRASTRUCTURE_EXIT_CODE } from "#src/errors/infrastructure-failure.ts";

const UNLOCK_TIME_PATTERN = /unlockTime: (\S+)/;

interface CliResult {
	exitCode: number;
	stderr: string;
	stdout: string;
}

export function quotaUnlockTime(result: CliResult): string | undefined {
	if (
		result.exitCode !== INFRASTRUCTURE_EXIT_CODE ||
		!result.stderr.includes("kind: create-quota")
	) {
		return undefined;
	}

	return UNLOCK_TIME_PATTERN.exec(result.stderr)?.[1] ?? "an unknown time";
}
