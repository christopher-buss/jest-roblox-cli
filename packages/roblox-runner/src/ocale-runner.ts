import type { OpenCloudError, Result } from "@bedrock-rbx/ocale";
import type { LuauExecutionTask } from "@bedrock-rbx/ocale/luau-execution";
import { LuauExecutionClient } from "@bedrock-rbx/ocale/luau-execution";
import { PlacesClient } from "@bedrock-rbx/ocale/places";

import type buffer from "node:buffer";

import type { PacedConnection } from "./client-options.ts";
import { createClientOptions } from "./client-options.ts";
import { CloudUploads } from "./cloud-uploads.ts";
import { readPlaceFile } from "./file-system.ts";
import type { PollContext } from "./poll-diagnosis.ts";
import { describeTaskFailure, resolveBudgets } from "./poll-diagnosis.ts";
import type { QuotaLockoutScope, QuotaLockoutStore } from "./quota-lockout.ts";
import type {
	ExecuteScriptOptions,
	RemoteRunner,
	RunnerCredentials,
	ScriptResult,
	UploadPlaceOptions,
	UploadPlaceResult,
} from "./runner-types.ts";
import { refuseRememberedLockout, rememberQuotaRefusal } from "./submit-diagnosis.ts";
import { completedResult } from "./task-envelope.ts";
import { TaskReads } from "./task-reads.ts";
import { toExecutionError } from "./task-stall-error.ts";
import { TaskSubmission } from "./task-submission.ts";

/**
 * Injectable adapters and SDK request policy for one runner.
 */
export interface OcaleRunnerOptions extends Pick<
	PacedConnection,
	"baseUrl" | "httpClient" | "sleep"
> {
	/**
	 * Inject capacity polling separately from SDK retry sleep.
	 */
	capacityWaitAsync?: (ms: number, signal: AbortSignal | undefined) => Promise<void>;
	/**
	 * Max retry attempts the underlying Open Cloud client makes per request.
	 * Defaults to the client's own default (3). Counts unguided 429s, 5xx and
	 * transport retries; a 429 with `retry-after` > 0 spends none.
	 */
	maxRetries?: number | undefined;
	/**
	 * Delay before each task poll, given the time since polling began.
	 * Defaults to the Open Cloud client's own cadence.
	 */
	pollDelay?: (elapsedMs: number) => number;
	/**
	 * Where to remember a task-create quota refusal. While a recorded refusal
	 * is in force, a task create fails with `TaskQuotaError` and sends no
	 * request. Off when unset.
	 */
	quotaLockout?: QuotaLockoutStore | undefined;
	/**
	 * Supply place bytes without accessing the host filesystem.
	 */
	readFile?: (filePath: string) => buffer.Buffer;
}

interface TaskObservation extends PollContext {
	deadlineMs: number;
	observationSignal: AbortSignal | undefined;
	startTime: number;
}

/**
 * Uploads places and observes remote tasks without duplicating accepted work.
 */
export class OcaleRunner implements RemoteRunner {
	private readonly quotaLockout: QuotaLockoutScope | undefined;
	private readonly reads: TaskReads;
	private readonly submission: TaskSubmission;
	private readonly uploads: CloudUploads;

	constructor(credentials: RunnerCredentials, options?: OcaleRunnerOptions) {
		const clientOptions = createClientOptions(credentials.apiKey, options);
		const luau = new LuauExecutionClient(clientOptions);

		this.reads = new TaskReads(luau, options?.pollDelay);
		this.submission = new TaskSubmission({
			capacityWaitAsync: options?.capacityWaitAsync,
			clientOptions,
			credentials,
			luau,
		});
		const store = options?.quotaLockout;
		this.quotaLockout = store === undefined ? undefined : { apiKey: credentials.apiKey, store };
		this.uploads = new CloudUploads({
			credentials,
			places: new PlacesClient(clientOptions),
			readFile: options?.readFile ?? readPlaceFile,
		});
	}

	/**
	 * Submit once and observe until a terminal result or host deadline.
	 * @param input - Script, task deadline, submission policy and observation signal.
	 * @returns Output values and total elapsed host time.
	 * @rejects When submission, execution or observation fails.
	 */
	public async executeScriptAsync(input: ExecuteScriptOptions): Promise<ScriptResult> {
		const options = { ...input };
		if (options.timeout <= 0) {
			throw new Error("Timeout must be a positive number");
		}

		const startTime = Date.now();
		const budgets = resolveBudgets(options.timeout, options.pollBudget);
		const deadlineMs = startTime + budgets.pollBudgetMs;

		const submitted = await this.submitOnceUnlockedAsync(options, {
			deadlineMs,
			timeoutSeconds: budgets.timeoutSeconds,
		});
		options.onSubmitted?.();
		const pollDeadlineMs =
			options.submitBudget === undefined ? deadlineMs : Date.now() + budgets.pollBudgetMs;
		return this.observeTaskAsync({
			...budgets,
			bootProven: options.bootProven ?? false,
			deadlineMs: pollDeadlineMs,
			observationSignal: options.observationSignal,
			placeVersion: options.placeVersion,
			ref: submitted.ref,
			startTime,
			submittedState: submitted.state,
		});
	}

	/**
	 * Save or publish place bytes through the configured SDK client.
	 * @param options - File path and save-or-publish selection.
	 * @returns Accepted place version and elapsed upload time.
	 */
	public async uploadPlaceAsync(options: UploadPlaceOptions): Promise<UploadPlaceResult> {
		return this.uploads.uploadPlaceAsync(options);
	}

	private async observeTaskAsync(context: TaskObservation): Promise<ScriptResult> {
		const result = await this.reads.pollAsync({
			deadlineMs: context.deadlineMs,
			ref: context.ref,
			signal: context.observationSignal,
			timeoutMs: Math.max(0, context.deadlineMs - Date.now()),
		});
		return this.toScriptResultAsync(result, context);
	}

	private async recoverTaskAsync(
		context: TaskObservation,
		signal: AbortSignal | undefined,
	): Promise<ScriptResult> {
		const result = await this.reads.pollAsync({
			ref: context.ref,
			signal,
			timeoutMs: context.recoveryPollBudgetMs,
		});
		return this.toScriptResultAsync(result, {
			...context,
			observationSignal: signal,
			pollBudgetMs: context.recoveryPollBudgetMs,
		});
	}

	private async submitOnceUnlockedAsync(
		options: ExecuteScriptOptions,
		budget: { deadlineMs: number; timeoutSeconds: number },
	): Promise<LuauExecutionTask> {
		const quota = this.quotaLockout;
		if (quota === undefined) {
			return this.submission.submitAsync(options, budget);
		}

		refuseRememberedLockout(quota, {
			placeVersion: options.placeVersion,
			timeoutSeconds: budget.timeoutSeconds,
		});
		return this.submission.submitAsync(options, budget).catch((err) => {
			throw rememberQuotaRefusal(err, quota);
		});
	}

	private async toScriptResultAsync(
		result: Result<LuauExecutionTask, OpenCloudError>,
		context: TaskObservation,
	): Promise<ScriptResult> {
		if (!result.success) {
			throw toExecutionError({
				context,
				error: result.err,
				readResultAsync: async (signal) => this.recoverTaskAsync(context, signal),
			});
		}

		const task = result.data;
		if (task.state === "COMPLETE") {
			return completedResult(task, context.startTime);
		}

		if (task.state === "FAILED") {
			const logTail = await this.reads.readFailureLogTailAsync({
				ref: task.ref,
				signal: context.observationSignal,
			});
			throw new Error(describeTaskFailure(task, logTail));
		}

		throw new Error(`Execution was cancelled (task ${task.ref.taskId})`);
	}
}
