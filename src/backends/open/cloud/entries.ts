import type { ScriptResult } from "@isentinel/roblox-runner";

import type { Except } from "type-fest";

import type { WireEnvelopeEntry } from "../../../protocol/envelope.ts";
import type { DecodedEnvelope } from "../../envelope.ts";
import { decodeEnvelope } from "../../envelope.ts";
import type { BackendResult } from "../../interface.ts";

export type CollectedEntries = Map<number, CollectedEntry>;

export type DispatchOutcome = Except<BackendResult, "timing">;

interface CollectedEntry {
	entry: WireEnvelopeEntry;
	gameOutput: string | undefined;
}

interface StealingEnvelope extends DecodedEnvelope {
	gameOutput: string | undefined;
}

export function toDispatchOutcome(bailed: boolean, collected: CollectedEntries): DispatchOutcome {
	const rawResults = Array.from(
		collected.values(),
		({ entry: { jobIndex, ...entry }, gameOutput }) => {
			return { entry, fallbackGameOutput: gameOutput, jobIndex };
		},
	);
	return { bailed, rawResults };
}

export function parseStealingEnvelope(result: ScriptResult): StealingEnvelope {
	return { ...decodeEnvelope(requireJestOutput(result)), gameOutput: result.outputs[1] };
}

export function addEntriesToMap({
	collected,
	entries,
	gameOutput,
}: {
	readonly collected: CollectedEntries;
	readonly entries: Array<WireEnvelopeEntry>;
	readonly gameOutput: string | undefined;
}): void {
	for (const entry of entries) {
		if (!collected.has(entry.jobIndex)) {
			collected.set(entry.jobIndex, { entry, gameOutput });
		}
	}
}

export function aggregateEntriesByJob(
	taskEnvelopes: ReadonlyArray<{
		entries: Array<WireEnvelopeEntry>;
		gameOutput: string | undefined;
	}>,
): CollectedEntries {
	const collected: CollectedEntries = new Map();
	for (const { entries, gameOutput } of taskEnvelopes) {
		addEntriesToMap({ collected, entries, gameOutput });
	}

	return collected;
}

function requireJestOutput(result: ScriptResult): string {
	const jestOutput = result.outputs[0];
	if (jestOutput === undefined) {
		throw new Error(`No test results in output. Got: ${JSON.stringify(result.outputs)}`);
	}

	return jestOutput;
}
