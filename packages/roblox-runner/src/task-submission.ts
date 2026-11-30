import type {
	HttpClient,
	OpenCloudClientOptions,
	RequestOptions,
	SleepFunc,
} from "@bedrock-rbx/ocale";
import type {
	LuauExecutionTask,
	SubmitAtHeadParameters,
	SubmitAtVersionParameters,
} from "@bedrock-rbx/ocale/luau-execution";
import { LuauExecutionClient } from "@bedrock-rbx/ocale/luau-execution";

import { AsyncLocalStorage } from "node:async_hooks";

import type { CapacitySubmitClientOptions } from "./capacity-submit-client.ts";
import { createCapacitySubmitClient } from "./capacity-submit-client.ts";
import { createSubmitRequestOptions } from "./client-options.ts";
import type { ExecuteScriptOptions, RunnerCredentials } from "./runner-types.ts";
import {
	combineSubmitSignals,
	createSubmitBudgetController,
	pauseBudgetWhileWaiting,
	waitForSubmitRetryAsync,
} from "./submit-budget.ts";
import type { SubmitBudgetController } from "./submit-budget.ts";
import { isEdgeRateLimited, refuseUnfitWait, toSubmitError } from "./submit-diagnosis.ts";
import { buildTaskParameters } from "./task-envelope.ts";

type SubmitResult = Awaited<ReturnType<LuauExecutionClient["tasks"]["submit"]>>;

type TaskParameters = SubmitAtHeadParameters | SubmitAtVersionParameters;

interface TaskSubmissionOptions {
	capacityWaitAsync: CapacitySubmitClientOptions["waitAsync"];
	clientOptions: OpenCloudClientOptions & { httpClient: HttpClient };
	credentials: RunnerCredentials;
	luau: LuauExecutionClient;
}

interface SubmitTaskOptions {
	deadlineMs: number;
	isSubmitIdempotent: boolean;
	retrySubmitTransportErrors: boolean;
	signal: AbortSignal | undefined;
	submitBudget: number | undefined;
	submitCapacityBudget: number | undefined;
	timeout: number;
}

const DEFAULT_MAX_RETRIES = 3;

const EDGE_RETRY_FLOOR_MS = 1000;

export class TaskSubmission {
	private readonly capacityBudgetContext = new AsyncLocalStorage<SubmitBudgetController>();
	private readonly capacityLuau: LuauExecutionClient;
	private readonly credentials: RunnerCredentials;
	private readonly luau: LuauExecutionClient;
	private readonly maxRetries: number;
	private readonly sleep: SleepFunc;

	constructor({ capacityWaitAsync, clientOptions, credentials, luau }: TaskSubmissionOptions) {
		this.credentials = credentials;
		this.luau = luau;
		this.capacityLuau = new LuauExecutionClient({
			...clientOptions,
			httpClient: this.createCapacityTransport(clientOptions, capacityWaitAsync),
		});
		this.maxRetries = clientOptions.maxRetries ?? DEFAULT_MAX_RETRIES;
		this.sleep = clientOptions.sleep ?? waitForSubmitRetryAsync;
	}

	public async submitAsync(
		{
			binaryInput,
			isSubmitIdempotent = false,
			observationSignal,
			placeVersion,
			retrySubmitTransportErrors = true,
			script,
			submitBudget,
			submitCapacityBudget,
			timeout,
		}: ExecuteScriptOptions,
		{ deadlineMs, timeoutSeconds }: { deadlineMs: number; timeoutSeconds: number },
	): Promise<LuauExecutionTask> {
		const taskParameters = buildTaskParameters({
			binaryInput,
			credentials: this.credentials,
			placeVersion,
			script,
			timeoutSeconds,
		});
		const submitted = await this.submitTaskAsync(taskParameters, {
			deadlineMs,
			isSubmitIdempotent,
			retrySubmitTransportErrors,
			signal: observationSignal,
			submitBudget,
			submitCapacityBudget,
			timeout,
		});
		if (!submitted.success) {
			throw toSubmitError(submitted.err, {
				apiKey: this.credentials.apiKey,
				placeVersion,
				timeoutSeconds,
			});
		}

		return submitted.data;
	}

	private createCapacityTransport(
		{ httpClient, maxRetries }: OpenCloudClientOptions & { httpClient: HttpClient },
		capacityWaitAsync: CapacitySubmitClientOptions["waitAsync"],
	): HttpClient {
		return maxRetries === 0
			? httpClient
			: createCapacitySubmitClient(httpClient, {
					onAdmissionWait: (milliseconds) => {
						this.capacityBudgetContext.getStore()?.defer(milliseconds);
					},
					onCapacityProgress: ({ fingerprint }) => {
						this.capacityBudgetContext.getStore()?.progress(fingerprint);
					},
					placeId: this.credentials.placeId,
					universeId: this.credentials.universeId,
					...(capacityWaitAsync === undefined ? {} : { waitAsync: capacityWaitAsync }),
				});
	}

	private async createTaskAsync(
		taskParameters: TaskParameters,
		submitOptions: RequestOptions & { deadlineMs: number },
	): Promise<SubmitResult> {
		const options = { ...submitOptions, retryableStatuses: [] };
		let result = await this.luau.tasks.submit(taskParameters, options);
		for (let retry = 0; retry < this.maxRetries && isEdgeRateLimited(result); retry += 1) {
			const waitMs = Math.max(result.err.retryAfterSeconds * 1000, EDGE_RETRY_FLOOR_MS);
			const refusal = refuseUnfitWait({
				cause: result.err,
				deadlineMs: submitOptions.deadlineMs,
				waitMs,
			});
			if (refusal !== undefined) {
				return { err: refusal, success: false };
			}

			await this.sleep(waitMs, submitOptions.signal);
			result = await this.luau.tasks.submit(taskParameters, options);
		}

		return result;
	}

	private async submitTaskAsync(
		taskParameters: TaskParameters,
		{
			deadlineMs,
			isSubmitIdempotent,
			retrySubmitTransportErrors,
			signal,
			submitBudget,
			submitCapacityBudget,
			timeout,
		}: SubmitTaskOptions,
	): Promise<SubmitResult> {
		const budgetAbort = new AbortController();
		const submitSignal = combineSubmitSignals(signal, budgetAbort.signal);
		const submitOptions = createSubmitRequestOptions({
			isSubmitIdempotent,
			retrySubmitTransportErrors,
			signal: submitSignal,
			submitBudget,
			timeout,
		});
		if (submitBudget === undefined) {
			return isSubmitIdempotent
				? this.luau.tasks.submit(taskParameters, { ...submitOptions, deadlineMs })
				: this.createTaskAsync(taskParameters, { ...submitOptions, deadlineMs });
		}

		const budget = createSubmitBudgetController({
			budgetMs: submitBudget,
			cancelSubmitting: () => {
				budgetAbort.abort("submit budget expired");
			},
			capacityBudgetMs: submitCapacityBudget ?? 0,
		});
		const submitting = this.capacityBudgetContext.run(budget, async () => {
			return this.capacityLuau.tasks.submit(taskParameters, {
				...submitOptions,
				onAdmissionWait: pauseBudgetWhileWaiting(budget),
			});
		});
		return budget.raceAsync(submitting);
	}
}
