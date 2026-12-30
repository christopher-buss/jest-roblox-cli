import type { OpenCloudError } from "@bedrock-rbx/ocale";
import {
	ApiError,
	NetworkError,
	PollTimeoutError,
	RequestDeadlineExceededError,
	RetryDelayExceededError,
} from "@bedrock-rbx/ocale";
import type { FailedTask, LuauExecutionTaskRef } from "@bedrock-rbx/ocale/luau-execution";

import { type } from "arktype";

export interface PollContext {
	readonly bootProven: boolean;
	readonly hasDefaultBudget: boolean;
	readonly placeVersion: number | undefined;
	readonly pollBudgetMs: number;
	readonly recoveryPollBudgetMs: number;
	readonly ref: LuauExecutionTaskRef;
	readonly submittedState: string;
	readonly timeoutSeconds: number;
}

export const FAILURE_LOG_TAIL = 20;

const FAILURE_LOG_MESSAGE_LIMIT = 400;

const TASK_DEADLINE_GRACE_MS = 45_000;

const MAX_TASK_TIMEOUT_SECONDS = 300;

const taskFieldsSchema = type("Record<string, unknown>");

export function resolveBudgets(
	timeout: number,
	pollBudget: number | undefined,
): {
	hasDefaultBudget: boolean;
	pollBudgetMs: number;
	recoveryPollBudgetMs: number;
	timeoutSeconds: number;
} {
	const timeoutSeconds = Math.min(Math.floor(timeout / 1000), MAX_TASK_TIMEOUT_SECONDS);
	const recoveryPollBudgetMs = Math.max(timeout, timeoutSeconds * 1000 + TASK_DEADLINE_GRACE_MS);
	return {
		hasDefaultBudget: pollBudget === undefined,
		pollBudgetMs: pollBudget ?? recoveryPollBudgetMs,
		recoveryPollBudgetMs,
		timeoutSeconds,
	};
}

export function describeTaskRef(ref: LuauExecutionTaskRef): string {
	// Built from the ref because ocale parses the raw server path away.
	return (
		`universes/${ref.universeId}/places/${ref.placeId}` +
		`/versions/${String(ref.versionId)}` +
		`/luau-execution-sessions/${String(ref.sessionId)}/tasks/${ref.taskId}`
	);
}

export function readTaskField(task: unknown, key: string): unknown {
	const fields = taskFieldsSchema(task);
	return fields instanceof type.errors ? undefined : fields[key];
}

export function toPollError(err: OpenCloudError, context: PollContext): Error {
	if (!(err instanceof PollTimeoutError)) {
		return new Error(err.message, { cause: err });
	}

	const lines = [
		"Execution timed out: Roblox never reported a terminal state for the task " +
			`within ${String(Math.round(context.pollBudgetMs / 1000))}s${describeBudgetOrigin(context)}.`,
		`  task: ${describeTaskRef(context.ref)}`,
		`  last observed state: ${readObservedState(err.lastObservedTask)}`,
		...describeSuspects(context),
	];
	return new Error(lines.join("\n"), { cause: err });
}

export function describeUploadFailure(err: OpenCloudError): string {
	if (err instanceof RequestDeadlineExceededError) {
		const retry =
			err instanceof RetryDelayExceededError
				? `retryAfterMs=${String(err.retryAfterMs)}, `
				: "";
		return `${err.message} (${retry}deadlineMs=${String(err.deadlineMs)})`;
	}

	if (!(err instanceof ApiError) && !(err instanceof NetworkError)) {
		return err.message;
	}

	const target = err.url === undefined ? "" : ` on ${err.method} ${err.url}`;
	const elapsed =
		err instanceof ApiError && err.elapsedMs !== undefined
			? ` after ${(err.elapsedMs / 1000).toFixed(1)}s`
			: "";
	return `${err.message}${target}${elapsed}`;
}

export function formatLogMessage({
	message,
	messageType,
}: {
	message: string;
	messageType: string;
}): string {
	const body =
		message.length > FAILURE_LOG_MESSAGE_LIMIT
			? `${message.slice(0, FAILURE_LOG_MESSAGE_LIMIT)}…`
			: message;
	return `[${messageType}] ${body}`;
}

export function describeTaskFailure(task: FailedTask, logTail: ReadonlyArray<string>): string {
	const lines = [
		`Roblox task failed (${task.error.code}): ${task.error.message}`,
		`  task: ${describeTaskRef(task.ref)}`,
	];
	if (logTail.length > 0) {
		lines.push("  Roblox output before the failure:");
		for (const line of logTail) {
			lines.push(`    ${line}`);
		}
	}

	return lines.join("\n");
}

function describeBudgetOrigin(context: PollContext): string {
	if (!context.hasDefaultBudget) {
		return "";
	}

	return (
		` (${String(context.timeoutSeconds)}s task deadline plus a ` +
		`${String(Math.round(TASK_DEADLINE_GRACE_MS / 1000))}s boot-lag allowance)`
	);
}

function describeSuspects(context: PollContext): Array<string> {
	const evidence = context.bootProven
		? "  This place version is known to boot; another task ran against it."
		: "  Place loading, execution, or result delivery may have stalled.";
	return [
		evidence,
		"  PROCESSING does not establish whether the script started or finished. " +
			"A timeout alone cannot authorize running it again; recovery requires an execution claim.",
	];
}

function readObservedState(task: unknown): string {
	const state = readTaskField(task, "state");
	return typeof state === "string" ? state : "unknown";
}
