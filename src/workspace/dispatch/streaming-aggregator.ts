import type { StreamingResultEntry } from "../../protocol/backends/streaming-summary.ts";
import { entryKey } from "../../protocol/envelope.ts";

export type StreamingAggregatorOnEntry = (entry: StreamingResultEntry) => void;

export interface StreamingAggregatorOptions {
	onEntry?: StreamingAggregatorOnEntry;
}

export class StreamingAggregator {
	private readonly entries: Array<StreamingResultEntry> = [];
	private readonly onEntry: StreamingAggregatorOnEntry | undefined;
	private readonly seen = new Set<string>();

	constructor(options: StreamingAggregatorOptions = {}) {
		this.onEntry = options.onEntry;
	}

	public accept(entry: StreamingResultEntry): boolean {
		const key = entryKey(entry.pkg, entry.project);
		if (this.seen.has(key)) {
			return false;
		}

		this.seen.add(key);
		this.entries.push(entry);
		this.onEntry?.(entry);
		return true;
	}

	public drain(): Array<StreamingResultEntry> {
		return [...this.entries];
	}
}
