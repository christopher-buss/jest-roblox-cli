/**
 * One staged package run, as `luau/staging/embedded-runner.luau` decodes it.
 *
 * @template Argv - The Jest argv the entry runs with.
 */
export interface EmbeddedEntry<Argv> {
	/** Jest argv of the run. */
	config: Argv;
	/** Staged package the materializer materializes. */
	pkg: string;
	/** Project display name the result is reported under. */
	project: string;
}

/** One work-stealing queue item: the entry it names. */
export type WorkQueueItem = Pick<EmbeddedEntry<unknown>, "pkg" | "project">;

export interface EmbeddedPayload<Argv> {
	bail?: boolean | undefined;
	bailMapId?: string;
	entries: Array<EmbeddedEntry<Argv>>;
	invisibilityWindowSeconds?: number;
	queueId?: string;
	queueTtlSeconds?: number | undefined;
	resultBudgetBytes?: number | undefined;
	runBudgetMs?: number;
	sortedMapId?: string;
	streamingTtlSeconds?: number | undefined;
	vmParallel?: number;
}
