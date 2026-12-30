import type { OpenCloudError } from "@bedrock-rbx/ocale";

import type { CreateQuotaEvidence } from "../poll/infrastructure-evidence.ts";
import { TaskSubmitError } from "./task-submit-error.ts";

/**
 * A task create the quota refused with a 429: a Roblox infrastructure failure,
 * not a Jest result.
 */
export class TaskQuotaError extends TaskSubmitError {
	/** Redacted quota evidence from the refused create. */
	public readonly evidence: CreateQuotaEvidence;

	public override name = "TaskQuotaError";

	constructor({
		cause,
		evidence,
		message,
	}: {
		/** The refusal the transport returned. */
		cause: OpenCloudError;
		/** Redacted quota evidence from the refused create. */
		evidence: CreateQuotaEvidence;
		/** The diagnostic text to throw with. */
		message: string;
	}) {
		super(cause, message);
		this.evidence = evidence;
	}
}
