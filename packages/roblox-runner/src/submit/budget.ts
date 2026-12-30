import type { AdmissionWaitObserver } from "@bedrock-rbx/ocale";

export interface SubmitBudgetController {
	defer(milliseconds: number): void;
	pause(): (() => void) | undefined;
	progress(fingerprint: string): void;
	raceAsync<T>(submitting: Promise<T>): Promise<T>;
}

const SUBMIT_EXPIRED = "submit-budget-expired";

/**
 * Optional host submission budgets in milliseconds.
 */
export interface SubmitDurationOptions {
	/**
	 * Maximum submission inactivity in milliseconds.
	 */
	submitBudget?: number;
	/**
	 * Additional absolute allowance for SDK and capacity admission waits.
	 */
	submitCapacityBudget?: number;
}

// eslint-disable-next-line flawless/max-lines-per-function -- timer lifecycle is one state machine
export function createSubmitBudgetController({
	budgetMs,
	cancelSubmitting,
	capacityBudgetMs,
}: {
	budgetMs: number;
	cancelSubmitting: () => void;
	capacityBudgetMs: number;
}): SubmitBudgetController {
	const maximumMs = budgetMs + capacityBudgetMs;
	const startedAt = Date.now();
	let inactivityDeadline = startedAt + budgetMs;
	const expired = Promise.withResolvers<typeof SUBMIT_EXPIRED>();
	const progress = new Set<string>();
	let timer: ReturnType<typeof setTimeout>;
	let isSettled = false;
	let waiting = 0;
	let waitingSince = startedAt;

	function arm(): void {
		clearTimeout(timer);
		const remainingMaximum = maximumMs - (Date.now() - startedAt);
		timer = setTimeout(
			() => {
				expired.resolve(SUBMIT_EXPIRED);
			},
			waiting > 0
				? remainingMaximum
				: Math.min(inactivityDeadline - Date.now(), remainingMaximum),
		);
	}

	arm();
	return {
		defer(milliseconds) {
			if (isSettled) {
				return;
			}

			inactivityDeadline = Math.min(startedAt + maximumMs, inactivityDeadline + milliseconds);
			arm();
		},
		pause() {
			if (isSettled || capacityBudgetMs === 0) {
				return;
			}

			if (waiting === 0) {
				waitingSince = Date.now();
			}

			waiting += 1;
			arm();
			let hasResumed = false;
			return () => {
				if (hasResumed || isSettled) {
					return;
				}

				hasResumed = true;
				waiting -= 1;
				if (waiting === 0) {
					inactivityDeadline += Date.now() - waitingSince;
					arm();
				}
			};
		},
		progress(nextFingerprint) {
			if (isSettled || progress.has(nextFingerprint)) {
				return;
			}

			progress.add(nextFingerprint);
			inactivityDeadline = Date.now() + budgetMs;
			waitingSince = Date.now();
			arm();
		},
		async raceAsync<T>(submitting: Promise<T>): Promise<T> {
			try {
				const outcome: typeof SUBMIT_EXPIRED | { value: T } = await Promise.race([
					submitting.then((value) => ({ value })),
					expired.promise,
				]);
				if (outcome === SUBMIT_EXPIRED) {
					cancelSubmitting();
					if (capacityBudgetMs === 0) {
						throw new Error(
							`Open Cloud did not accept the task within ${describeSeconds(budgetMs)}. ` +
								"Open Cloud may be throttling creates, or the place may have no task slots available.",
						);
					}

					throw new Error(
						"Open Cloud did not accept the task " +
							`(${describeSeconds(budgetMs)} inactivity limit; ${describeSeconds(maximumMs)} maximum). ` +
							"Open Cloud may be throttling creates, " +
							"or the place may have no task slots available.",
					);
				}

				return outcome.value;
			} finally {
				isSettled = true;
				clearTimeout(timer);
			}
		},
	};
}

export function pauseBudgetWhileWaiting(budget: SubmitBudgetController): AdmissionWaitObserver {
	// One resume suffices: the SDK never nests one request's waits.
	let resume: (() => void) | undefined;
	return ({ phase, reason }) => {
		// 5xx backoff stays charged; `defer` already credits a 429 `retry-after`.
		if (reason === "retry-delay") {
			return;
		}

		if (phase === "started") {
			resume = budget.pause();
			return;
		}

		resume?.();
		resume = undefined;
	};
}

export async function waitForSubmitRetryAsync(ms: number, signal?: AbortSignal): Promise<void> {
	await new Promise<void>((resolve) => {
		function finish(): void {
			clearTimeout(timer);
			signal?.removeEventListener("abort", finish);
			resolve();
		}

		const timer = setTimeout(finish, ms);
		signal?.addEventListener("abort", finish);
	});
}

/**
 * Maximum wall time of an explicitly budgeted task submission.
 * @param options - Submission inactivity and additional capacity allowances.
 * @returns Combined submission allowance, or undefined for unbudgeted submissions.
 */
export function maximumSubmitDuration(
	options: SubmitDurationOptions & {
		/** Maximum submission inactivity in milliseconds. */
		submitBudget: number;
	},
): number;
/**
 * Maximum wall time of an explicitly budgeted task submission.
 * @param options - Submission inactivity and additional capacity allowances.
 * @returns Combined submission allowance, or undefined for unbudgeted submissions.
 */
export function maximumSubmitDuration(options: SubmitDurationOptions): number | undefined;
export function maximumSubmitDuration(options: SubmitDurationOptions): number | undefined {
	return options.submitBudget === undefined
		? undefined
		: options.submitBudget + (options.submitCapacityBudget ?? 0);
}

export function combineSubmitSignals(
	caller: AbortSignal | undefined,
	budget: AbortSignal,
): AbortSignal {
	return caller === undefined ? budget : AbortSignal.any([caller, budget]);
}

function describeSeconds(ms: number): string {
	return `${String(Math.round(ms / 1000))}s`;
}
