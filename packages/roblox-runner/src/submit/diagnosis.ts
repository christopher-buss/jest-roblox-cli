import {
	RateLimitError,
	RateLimitWaitRefusedError,
	RetryDelayExceededError,
} from "@bedrock-rbx/ocale";
import type { OpenCloudError } from "@bedrock-rbx/ocale";
import type { LuauExecutionClient } from "@bedrock-rbx/ocale/luau-execution";

import { type } from "arktype";

import type { RefusedCreate } from "../poll/infrastructure-evidence.ts";
import {
	collectQuotaEvidence,
	computeUnlockTime,
	redactSecret,
} from "../poll/infrastructure-evidence.ts";
import type { ActiveQuotaLockout, QuotaLockoutScope } from "./quota-lockout.ts";
import { readQuotaLockout, recordQuotaLockout } from "./quota-lockout.ts";
import { TaskQuotaError } from "./task-quota-error.ts";
import { TaskSubmitError } from "./task-submit-error.ts";

const MINUTE_WINDOW_SECONDS = 60;
const ISO_MILLISECONDS = /\.\d{3}Z$/u;
const edgeRateLimitSchema = type({ errors: "unknown[]" });
function isEdgeRefusal(err: RateLimitError): boolean {
	return !(edgeRateLimitSchema(err.details) instanceof type.errors);
}

function isLockoutRefusal(err: RateLimitError): boolean {
	return !isEdgeRefusal(err) && err.retryAfterSeconds > MINUTE_WINDOW_SECONDS;
}

function isLockoutQuotaError(error: TaskQuotaError): boolean {
	const rateLimit = error.cause instanceof RateLimitError ? error.cause : error.cause.cause;
	return rateLimit instanceof RateLimitError && isLockoutRefusal(rateLimit);
}

const serverErrorSchema = type({ code: "string", message: "string" });

type SubmitResult = Awaited<ReturnType<LuauExecutionClient["tasks"]["submit"]>>;

export function toSubmitError(err: OpenCloudError, task: RefusedCreate): Error {
	if (
		(err instanceof RetryDelayExceededError || err instanceof RateLimitWaitRefusedError) &&
		err.cause instanceof RateLimitError
	) {
		return toQuotaError({ err, headline: err.message, rateLimit: err.cause, task });
	}

	if (!(err instanceof RateLimitError)) {
		return new TaskSubmitError(err);
	}

	const details = serverErrorSchema(err.details);
	const headline =
		details instanceof type.errors ? err.message : `${details.code}: ${details.message}`;
	return toQuotaError({ err, headline, rateLimit: err, task });
}

export function refuseRememberedLockout(
	{ apiKey, store }: QuotaLockoutScope,
	task: Pick<RefusedCreate, "placeVersion" | "timeoutSeconds">,
): void {
	const lockout = readQuotaLockout(store, apiKey);
	if (lockout !== undefined) {
		throw toRememberedQuotaError(lockout, task);
	}
}

export function rememberQuotaRefusal(
	error: unknown,
	{ apiKey, store }: QuotaLockoutScope,
): unknown {
	if (error instanceof TaskQuotaError && isLockoutQuotaError(error)) {
		recordQuotaLockout(store, {
			apiKey,
			unlockTime: error.evidence.unlockTime,
		});
	}

	return error;
}

export function isEdgeRateLimited(
	result: SubmitResult,
): result is Extract<SubmitResult, { success: false }> & { err: RateLimitError } {
	// Only the edge rate limit answers with a bare `errors` list; dmaas never
	// saw it.
	return !result.success && result.err instanceof RateLimitError && isEdgeRefusal(result.err);
}

export function refuseUnfitWait({
	cause,
	deadlineMs,
	waitMs,
}: {
	cause: OpenCloudError;
	deadlineMs: number;
	waitMs: number;
}): RetryDelayExceededError | undefined {
	const remainingMs = Math.max(0, deadlineMs - Date.now());
	if (waitMs <= remainingMs) {
		return undefined;
	}

	return new RetryDelayExceededError(
		"Open Cloud asked the task create to wait before retrying, past the task deadline: " +
			`would wait ${String(Math.round(waitMs / 1000))}s; ${String(Math.round(remainingMs / 1000))}s remain`,
		{ cause, deadlineMs, remainingMs, retryAfterMs: waitMs },
	);
}

function describeLockoutUnlock(err: RateLimitError): Array<string> {
	if (!isLockoutRefusal(err)) {
		return [];
	}

	const unlock = computeUnlockTime(err);
	return [
		"  Roblox refused task creates for longer than its per-minute limit; " +
			`this account can create tasks again at ${unlock.toISOString().replace(ISO_MILLISECONDS, "Z")}.`,
	];
}

function describeRateLimit(err: RateLimitError): Array<string> {
	return [
		...describeLockoutUnlock(err),
		...(err.code === undefined ? [] : [`  code: ${err.code}`]),
		...Object.entries(err.responseHeaders ?? {}).map(([name, value]) => `  ${name}: ${value}`),
	];
}

function toQuotaError({
	err,
	headline,
	rateLimit,
	task,
}: {
	err: OpenCloudError;
	headline: string;
	rateLimit: RateLimitError;
	task: RefusedCreate;
}): TaskQuotaError {
	const message = [headline, ...describeRateLimit(rateLimit)].join("\n");
	return new TaskQuotaError({
		cause: err,
		evidence: collectQuotaEvidence(rateLimit, task),
		message: redactSecret(message, task.apiKey),
	});
}

function toRememberedQuotaError(
	lockout: ActiveQuotaLockout,
	task: Pick<RefusedCreate, "placeVersion" | "timeoutSeconds">,
): TaskQuotaError {
	const message = [
		`Roblox refused task creates for this API key until ${lockout.unlockTime}; this run created no task.`,
		`  An earlier run on this machine recorded the refusal in ${lockout.recordPath}.`,
	].join("\n");
	return new TaskQuotaError({
		cause: new RateLimitError(message, { retryAfterSeconds: lockout.retryAfterSeconds }),
		evidence: {
			code: undefined,
			headers: {},
			kind: "create-quota",
			placeVersion: task.placeVersion,
			retryAfterSeconds: lockout.retryAfterSeconds,
			timeoutSeconds: task.timeoutSeconds,
			unlockTime: lockout.unlockTime,
		},
		message,
	});
}
