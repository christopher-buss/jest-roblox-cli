import { RESPONSE_UNPARSEABLE, TRANSIENT_TRANSPORT_CODES } from "@bedrock-rbx/ocale";
import type { OpenCloudError, Result } from "@bedrock-rbx/ocale";
import type {
	LuauExecutionClient,
	LuauExecutionTask,
	LuauExecutionTaskRef,
} from "@bedrock-rbx/ocale/luau-execution";

import { FAILURE_LOG_TAIL, formatLogMessage } from "./poll-diagnosis.ts";

const POLL_RETRYABLE_TRANSPORT_CODES = [...TRANSIENT_TRANSPORT_CODES, RESPONSE_UNPARSEABLE];

/**
 * Controls Open Cloud task polling and the log messages in failure
 * diagnostics.
 */
export interface TaskReadOptions {
	/** Omit matching raw messages before selecting the failure log tail. */
	omitLogMessage?: (message: string) => boolean;
	/**
	 * Delay before each task poll, given the time since polling began.
	 * Defaults to the Open Cloud client's own cadence.
	 */
	pollDelay?: (elapsedMs: number) => number;
}

export class TaskReads {
	private readonly luau: LuauExecutionClient;
	private readonly options: TaskReadOptions;

	constructor(luau: LuauExecutionClient, options: TaskReadOptions = {}) {
		this.luau = luau;
		this.options = options;
	}

	public async pollAsync({
		deadlineMs,
		ref,
		signal,
		timeoutMs,
	}: {
		deadlineMs?: number;
		ref: LuauExecutionTaskRef;
		signal?: AbortSignal | undefined;
		timeoutMs: number;
	}): Promise<Result<LuauExecutionTask, OpenCloudError>> {
		return this.luau.tasks.pollUntilDone(ref, {
			...(deadlineMs === undefined ? {} : { deadlineMs }),
			...(this.options.pollDelay === undefined ? {} : { pollDelay: this.options.pollDelay }),
			retryableTransportCodes: POLL_RETRYABLE_TRANSPORT_CODES,
			...(signal === undefined ? {} : { signal }),
			timeoutMs,
		});
	}

	public async readFailureLogTailAsync({
		ref,
		signal,
	}: {
		ref: LuauExecutionTaskRef;
		signal: AbortSignal | undefined;
	}): Promise<Array<string>> {
		let page;
		try {
			page = await this.luau.tasks.listLogs({ ref }, signal === undefined ? {} : { signal });
		} catch {
			return [];
		}

		if (!page.success) {
			return [];
		}

		const { omitLogMessage } = this.options;
		return page.data.messages
			.filter(({ message }) => omitLogMessage?.(message) !== true)
			.slice(-FAILURE_LOG_TAIL)
			.map(formatLogMessage);
	}
}
