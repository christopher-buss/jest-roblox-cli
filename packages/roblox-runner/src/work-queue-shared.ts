import type { OpenCloudError, Result } from "@bedrock-rbx/ocale";
import type {
	DequeueQueueItemsParameters,
	EnqueueQueueItemParameters,
	QueueItem,
	StorageClient,
} from "@bedrock-rbx/ocale/storage";

/**
 * SDK-supported MemoryStore queue payload.
 */
export type QueueData = EnqueueQueueItemParameters["data"];

export interface QueueRead {
	readonly items: ReadonlyArray<QueueItem>;
	readonly readId: string | undefined;
}

type BestEffortDequeueParameters = DequeueQueueItemsParameters & {
	readonly allOrNothing?: never;
};

const EMPTY_READ_CODE = "NOT_FOUND";
const EMPTY_READ = {
	data: { items: [], readId: undefined },
	success: true,
} satisfies Result<QueueRead, never>;

export async function dequeueOrEmptyAsync(
	storage: StorageClient,
	parameters: BestEffortDequeueParameters,
): Promise<Result<QueueRead, OpenCloudError>> {
	const read = await storage.queues.dequeue(parameters);
	if (!read.success) {
		// Key on the canonical code, not the 404: a retired route also answers
		// 404.
		return read.err.code === EMPTY_READ_CODE ? EMPTY_READ : read;
	}

	if (read.data.items.length === 0) {
		return EMPTY_READ;
	}

	return { data: { items: read.data.items, readId: read.data.readId }, success: true };
}

export function msToSecondsCeil(ms: number): number {
	return Math.max(1, Math.ceil(ms / 1000));
}
