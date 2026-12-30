import { createJsonWorkQueueWriter, type WorkQueueWriter } from "@isentinel/roblox-runner";

import { randomUUID } from "node:crypto";

import { QUEUE_TTL_SECONDS } from "../protocol/limits.ts";
import type { WorkQueueItem as QueueItem } from "../protocol/payload/embedded-payload-types.ts";

const INVISIBILITY_BUFFER_SECONDS = 30;

/** Queue ID and timing that the materializer reads the queue with. */
export interface PreparedWorkStealing {
	/** Materializer-side invisibility window, in seconds. */
	invisibilityWindowSeconds: number;
	/** Per-run UUID-keyed queue name. */
	queueId: string;
	/** TTL the items were pushed with; the runner reuses it on put-back. */
	ttlSeconds: number;
}

/** Inputs of {@link prepareWorkStealingQueueAsync}. */
interface PrepareWorkStealingOptions {
	/** Open Cloud base URL; the public one when absent. */
	baseUrl?: string | undefined;
	/** Open Cloud access to the queue. */
	credentials: {
		/** Open Cloud API key with MemoryStore access. */
		apiKey: string;
		/** Universe that owns the queue. */
		universeId: string;
	};
	/** Items to push, one per package. */
	packages: ReadonlyArray<QueueItem>;
	/** Longest time one package may run, in seconds. */
	perPackageTimeoutSeconds: number;
	/** Builds the queue writer; an Open Cloud writer when absent. */
	queueFactory?: (queueId: string) => WorkQueueWriter<QueueItem>;
	/** Item TTL in seconds; a default when absent. */
	ttlSeconds?: number;
	/** Makes the queue ID; `randomUUID` when absent. */
	uuid?: () => string;
}

/**
 * Push every package onto a fresh per-run work-stealing queue.
 * @param options - Credentials, packages, per-package timeout and test seams.
 * @returns Queue ID, invisibility window and item TTL.
 * @rejects When the queue writer fails to enqueue.
 */
export async function prepareWorkStealingQueueAsync(
	options: PrepareWorkStealingOptions,
): Promise<PreparedWorkStealing> {
	const queueId = (options.uuid ?? randomUUID)();
	const ttlSeconds = options.ttlSeconds ?? QUEUE_TTL_SECONDS;
	const queue =
		options.queueFactory?.(queueId) ??
		createJsonWorkQueueWriter<QueueItem>({
			apiKey: options.credentials.apiKey,
			baseUrl: options.baseUrl,
			queueId,
			universeId: options.credentials.universeId,
		});

	await queue.enqueueAsync(options.packages, { ttlMs: ttlSeconds * 1000 });

	return {
		invisibilityWindowSeconds: options.perPackageTimeoutSeconds + INVISIBILITY_BUFFER_SECONDS,
		queueId,
		ttlSeconds,
	};
}
