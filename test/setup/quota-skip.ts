import { TaskQuotaError } from "@isentinel/roblox-runner";
import type { QuotaLockoutScope } from "@isentinel/roblox-runner/testing/unit";
import { readQuotaLockout } from "@isentinel/roblox-runner/testing/unit";

import type { TestContext } from "vitest";

import { INFRASTRUCTURE_EXIT_CODE } from "#src/utils/infrastructure-failure.ts";
import { NOTE_PREFIX } from "#test/setup/quota-skip-reporter.ts";

const UNLOCK_TIME_PATTERN = /unlockTime: (\S+)/;

interface CliResult {
	exitCode: number;
	stderr: string;
	stdout: string;
}

export function quotaSkipNote(result: CliResult): string | undefined {
	if (
		result.exitCode !== INFRASTRUCTURE_EXIT_CODE ||
		!result.stderr.includes("kind: create-quota")
	) {
		return undefined;
	}

	return refusalNote(UNLOCK_TIME_PATTERN.exec(result.stderr)?.[1] ?? "an unknown time");
}

export async function skipOnQuotaAsync<T>(context: TestContext, run: Promise<T>): Promise<T> {
	try {
		return await run;
	} catch (err) {
		const note = quotaErrorNote(err);
		context.skip(note !== undefined, note);
		throw err;
	}
}

export function skipWhileQuotaLocked(
	context: Pick<TestContext, "skip">,
	{ apiKey, store }: QuotaLockoutScope,
): void {
	const lockout = readQuotaLockout(store, apiKey);
	context.skip(
		lockout !== undefined,
		`${NOTE_PREFIX} a refusal recorded earlier on this machine holds until ${lockout?.unlockTime ?? ""}`,
	);
}

function refusalNote(unlockTime: string): string {
	return `${NOTE_PREFIX} Roblox refused the task create until ${unlockTime}`;
}

function quotaErrorNote(err: unknown): string | undefined {
	if (!(err instanceof TaskQuotaError)) {
		return undefined;
	}

	return refusalNote(err.evidence.unlockTime);
}
