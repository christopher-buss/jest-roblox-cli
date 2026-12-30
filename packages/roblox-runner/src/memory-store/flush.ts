import type { HttpClient } from "@bedrock-rbx/ocale";

import type { OpenCloudConnection } from "../open-cloud/client-options.ts";
import { requestOpenCloudAsync } from "../open-cloud/fetch.ts";

/** Universe-wide destructive flush authorization and transport. */
export type FlushMemoryStoreOptions = OpenCloudConnection;

/**
 * Issue the **universe-wide** `memory-store:flush`. It destroys every queue,
 * sorted map, and hash map in the universe, including a concurrent run's
 * in-flight work. Never called automatically; the one legitimate caller is an
 * operator who owns the universe exclusively and asked for it by flag. The SDK
 * has no flush operation, so this goes through the raw {@link HttpClient}
 * seam. Throws on any failure: the caller opted into a destructive
 * precondition, so a flush that did not happen must not go unnoticed.
 * @param options - Universe identity, authorization and transport for the flush.
 * @rejects When the flush request fails or the server refuses it.
 */
export async function flushMemoryStoreAsync(options: FlushMemoryStoreOptions): Promise<void> {
	const result = await requestOpenCloudAsync(options, {
		method: "POST",
		url: `/cloud/v2/universes/${options.universeId}/memory-store:flush`,
	});
	if (!result.success) {
		throw new Error(
			`Failed to flush universe ${options.universeId} MemoryStore: ${result.err.message}`,
		);
	}
}
