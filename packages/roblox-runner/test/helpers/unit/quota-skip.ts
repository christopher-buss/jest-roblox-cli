import path from "node:path";

import type {
	QuotaLockoutFileSystem,
	QuotaLockoutScope,
	QuotaLockoutStore,
} from "#src/submit/quota-lockout.ts";
import { readQuotaLockout } from "#src/submit/quota-lockout.ts";
import { TaskQuotaError } from "#src/submit/task-quota-error.ts";
import type { QuotaSkipContext } from "#test/helpers/unit/quota-skip-context.d.ts";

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
 * Skips the test when Roblox refused its task create.
 *
 * @param context - The running test.
 * @param unlockTime - When the refusal ends, or `undefined` without a refusal.
 */
export function skipOnRefusal(context: QuotaSkipContext, unlockTime: string | undefined): void {
	if (unlockTime !== undefined) {
		skipOnQuota(context, `Roblox refused the task create until ${unlockTime}`);
	}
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
export async function skipOnQuotaAsync<T>(context: QuotaSkipContext, run: Promise<T>): Promise<T> {
	try {
		return await run;
	} catch (err) {
		skipOnRefusal(context, err instanceof TaskQuotaError ? err.evidence.unlockTime : undefined);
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
	context: QuotaSkipContext,
	{ apiKey, store }: QuotaLockoutScope,
): void {
	const lockout = readQuotaLockout(store, apiKey);
	if (lockout !== undefined) {
		skipOnQuota(
			context,
			`a refusal recorded earlier on this machine holds until ${lockout.unlockTime}`,
		);
	}
}

function skipOnQuota({ skip, task }: QuotaSkipContext, reason: string): never {
	task.meta.quotaRefusal = reason;
	return skip(`open-cloud-quota: ${reason}`);
}
