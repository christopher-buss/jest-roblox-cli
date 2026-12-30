import template from "../materializer.bundled.luau";
import type { EmbeddedEntry, EmbeddedPayload } from "../protocol/payload/embedded-payload-types.ts";
import { embedConfigJson } from "../protocol/payload/long-string.ts";
import { indexArgv, type IndexedJestArgv, type JestArgv } from "./jest-argv.ts";

export type MaterializerInput = EmbeddedEntry<IndexedJestArgv>;

export interface MaterializerJob {
	argv: JestArgv;
	displayName: string;
	pkg?: string | undefined;
}

export interface ScriptOptions {
	bail?: boolean;
	bailMapId?: string | undefined;
	queueTtlSeconds?: number;
	resultBudgetBytes?: number;
	streaming?: StreamingOptions;
}

interface StreamingOptions {
	sortedMapId: string;
	ttlSeconds?: number;
}

interface WorkStealingOptions extends ScriptOptions {
	inputs: Array<MaterializerInput>;
	invisibilityWindowSeconds: number;
	queueId: string;
}

type MaterializerPayload = Pick<
	EmbeddedPayload<IndexedJestArgv>,
	"bail" | "bailMapId" | "entries" | "sortedMapId" | "streamingTtlSeconds"
>;

type WorkStealingPayload = MaterializerPayload &
	Pick<EmbeddedPayload<IndexedJestArgv>, "queueTtlSeconds" | "resultBudgetBytes"> &
	Required<Pick<EmbeddedPayload<IndexedJestArgv>, "invisibilityWindowSeconds" | "queueId">>;

export function toMaterializerEntry(
	{ argv, displayName, pkg }: MaterializerJob,
	jobIndex: number,
): MaterializerInput {
	if (pkg === undefined) {
		throw new Error(
			`Workspace entry for project "${displayName}" is missing its package name (pkg)`,
		);
	}

	return { config: indexArgv(argv, jobIndex), pkg, project: displayName };
}

export function generateMaterializerScript(
	inputs: Array<MaterializerInput>,
	options: ScriptOptions = {},
): string {
	const payload = {
		...bailFields(options),
		entries: inputs,
		...streamingFields(options.streaming),
	} satisfies MaterializerPayload;
	return substitutePayload(payload);
}

export function generateWorkStealingScript(options: WorkStealingOptions): string {
	const payload = {
		...bailFields(options),
		entries: options.inputs,
		invisibilityWindowSeconds: options.invisibilityWindowSeconds,
		queueId: options.queueId,
		queueTtlSeconds: options.queueTtlSeconds,
		resultBudgetBytes: options.resultBudgetBytes,
		...streamingFields(options.streaming),
	} satisfies WorkStealingPayload;
	return substitutePayload(payload);
}

function bailFields(options: ScriptOptions): Pick<MaterializerPayload, "bail" | "bailMapId"> {
	if (options.bail !== true) {
		return {};
	}

	return {
		bail: true,
		...(options.bailMapId !== undefined ? { bailMapId: options.bailMapId } : {}),
	};
}

function streamingFields(
	streaming: StreamingOptions | undefined,
): Pick<MaterializerPayload, "sortedMapId" | "streamingTtlSeconds"> {
	if (streaming === undefined) {
		return {};
	}

	return {
		sortedMapId: streaming.sortedMapId,
		streamingTtlSeconds: streaming.ttlSeconds,
	};
}

function substitutePayload(payload: MaterializerPayload | WorkStealingPayload): string {
	return embedConfigJson(template, JSON.stringify(payload));
}
