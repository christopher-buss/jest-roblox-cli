import path from "node:path";
import type { TestContext } from "vitest";

import type {
	QuotaLockoutFileSystem,
	QuotaLockoutScope,
	QuotaLockoutStore,
} from "#src/quota-lockout.ts";
import { readQuotaLockout } from "#src/quota-lockout.ts";
import { TaskQuotaError } from "#src/task-quota-error.ts";
import { NOTE_PREFIX } from "#test/helpers/unit/quota-skip-reporter.ts";

/**
 * The refusals that every live test on this machine shares.
 *
 * @param fileSystem - The disk that holds the records.
 * @param temporaryDirectory - The machine's temporary folder.
 * @returns The record store.
 */
export function liveQuotaLockout(
	fileSystem: QuotaLockoutFileSystem,
	temporaryDirectory: string,
): QuotaLockoutStore {
	return {
		directory: path.join(temporaryDirectory, "jest-roblox", "quota-e2e-live"),
		fileSystem,
	};
}

/**
 * The skip note for a refused task create.
 *
 * @param unlockTime - When the refusal ends.
 * @returns A note that `QuotaSkipReporter` counts.
 */
export function quotaRefusalNote(unlockTime: string): string {
	return `${NOTE_PREFIX} Roblox refused the task create until ${unlockTime}`;
}

/**
 * Skips the test when the quota refuses the run.
 *
 * @template T - What the run returns.
 * @param context - The running test.
 * @param run - The live run.
 * @returns The value of the run.
 * @rejects With each other failure of the run.
 */
export async function skipOnQuotaAsync<T>(
	context: Pick<TestContext, "skip">,
	run: Promise<T>,
): Promise<T> {
	try {
		return await run;
	} catch (err) {
		const note =
			err instanceof TaskQuotaError ? quotaRefusalNote(err.evidence.unlockTime) : undefined;
		context.skip(note !== undefined, note);
		throw err;
	}
}

/**
 * Skips the test while a recorded refusal is in force.
 *
 * @param context - The running test.
 * @param scope - The key and the record folder.
 */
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
