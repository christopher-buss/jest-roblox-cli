import type { OpenCloudError } from "@bedrock-rbx/ocale";
import { PollTimeoutError } from "@bedrock-rbx/ocale";

import { ExecutionTimeoutError } from "./execution-timeout.ts";
import type { TaskStallEvidence } from "./infrastructure-evidence.ts";
import { collectStallEvidence } from "./infrastructure-evidence.ts";
import type { PollContext } from "./poll-diagnosis.ts";
import { toPollError } from "./poll-diagnosis.ts";
import type { ScriptResult } from "./runner-types.ts";

/**
 * A task that reached its deadline without a terminal state: a Roblox
 * infrastructure failure, not a Jest result.
 */
export class TaskStallError extends ExecutionTimeoutError {
	/** Inconclusive task evidence collected at the deadline. */
	public readonly evidence: TaskStallEvidence;

	public override name = "TaskStallError";

	constructor({
		error,
		evidence,
		readResultAsync,
	}: {
		/** The poll failure whose message and cause are kept. */
		error: Error;
		/** Inconclusive task evidence collected at the deadline. */
		evidence: TaskStallEvidence;
		/** Rereads the original task; it never submits another. */
		readResultAsync: (signal?: AbortSignal) => Promise<ScriptResult>;
	}) {
		super(error, readResultAsync);
		this.evidence = evidence;
	}
}

export function toExecutionError({
	context,
	error,
	readResultAsync,
}: {
	context: PollContext;
	error: OpenCloudError;
	readResultAsync: (signal?: AbortSignal) => Promise<ScriptResult>;
}): Error {
	const described = toPollError(error, context);
	if (!(error instanceof PollTimeoutError)) {
		return described;
	}

	return new TaskStallError({
		error: described,
		evidence: collectStallEvidence(context, error),
		readResultAsync,
	});
}
