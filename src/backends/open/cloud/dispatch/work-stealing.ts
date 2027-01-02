import process from "node:process";

import { errorMessage } from "../../../../errors/error-message.ts";
import { StreamingResultClient } from "../../../../memory-store/sorted-map-client.ts";
import type {
	PreparedWorkStealing,
	prepareWorkStealingQueueAsync,
} from "../../../../memory-store/work-stealing.ts";
import {
	generateWorkStealingScript,
	type MaterializerInput,
} from "../../../../runner-payload/materializer-script.ts";
import type { StreamingHooks } from "./pool.ts";

export interface PreparedStealing {
	script: string;
	streaming: StreamingHooks | undefined;
}

export interface WorkStealingDispatchInput {
	bail: boolean;
	credentials: WorkStealingCredentials;
	generateUuid: () => string;
	inputs: Array<MaterializerInput>;
	onPackageResult?: StreamingHooks["onPackageResult"] | undefined;
	prepareWorkStealingQueue: typeof prepareWorkStealingQueueAsync;
	taskTimeout: number;
}

interface WorkStealingCredentials {
	apiKey: string;
	baseUrl?: string | undefined;
	universeId: string;
}

interface BuildStreamingResult {
	hooks: StreamingHooks;
	sortedMapId: string;
}

export async function tryStealingDispatchAsync({
	bail,
	credentials,
	generateUuid,
	inputs,
	onPackageResult,
	prepareWorkStealingQueue,
	taskTimeout,
}: WorkStealingDispatchInput): Promise<PreparedStealing | undefined> {
	const streaming =
		onPackageResult !== undefined
			? buildStreaming({ credentials, generateUuid, onPackageResult })
			: undefined;

	let prepared: PreparedWorkStealing;
	try {
		// Enqueue last: a throw after this strands the items in the queue.
		prepared = await prepareWorkStealingQueue({
			baseUrl: credentials.baseUrl,
			credentials: { apiKey: credentials.apiKey, universeId: credentials.universeId },
			packages: inputs.map((entry) => ({ pkg: entry.pkg, project: entry.project })),
			perPackageTimeoutSeconds: longestPackageSeconds(inputs, taskTimeout),
		});
	} catch (err) {
		process.stderr.write(
			"Warning: could not set up the work-stealing queue, running packages " +
				`with no work-stealing: ${errorMessage(err)}\n` +
				"Grant the API key memory-store.queue:add/dequeue/discard so tasks " +
				"can rebalance instead of running a fixed share each.\n",
		);
		return undefined;
	}

	const script = buildStealingScript({ bail, generateUuid, inputs, prepared, streaming });
	return { script, streaming: streaming?.hooks };
}

function longestPackageSeconds(inputs: Array<MaterializerInput>, taskTimeout: number): number {
	let longestMs = 0;
	for (const { config } of inputs) {
		const budgetMs = config.runnerTimeoutMs;
		longestMs = Math.max(
			longestMs,
			budgetMs === undefined ? taskTimeout : Math.min(budgetMs, taskTimeout),
		);
	}

	return Math.ceil(longestMs / 1000);
}

function buildStreaming(input: {
	credentials: WorkStealingCredentials;
	generateUuid: () => string;
	onPackageResult: StreamingHooks["onPackageResult"];
}): BuildStreamingResult {
	const sortedMapId = input.generateUuid();
	const reader = new StreamingResultClient({
		baseUrl: input.credentials.baseUrl,
		credentials: {
			apiKey: input.credentials.apiKey,
			universeId: input.credentials.universeId,
		},
		mapId: sortedMapId,
	});

	return {
		hooks: { onPackageResult: input.onPackageResult, reader },
		sortedMapId,
	};
}

function buildStealingScript({
	bail,
	generateUuid,
	inputs,
	prepared,
	streaming,
}: {
	bail: boolean;
	generateUuid: () => string;
	inputs: Array<MaterializerInput>;
	prepared: PreparedWorkStealing;
	streaming: BuildStreamingResult | undefined;
}): string {
	return generateWorkStealingScript({
		bail,
		inputs,
		invisibilityWindowSeconds: prepared.invisibilityWindowSeconds,
		queueId: prepared.queueId,
		...(bail ? { bailMapId: generateUuid() } : {}),
		queueTtlSeconds: prepared.ttlSeconds,
		...(streaming === undefined ? {} : { streaming: { sortedMapId: streaming.sortedMapId } }),
	});
}
