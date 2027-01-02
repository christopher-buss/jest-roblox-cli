import type { ScriptResult } from "@isentinel/roblox-runner";

import type { Except } from "type-fest";

import type { WireEnvelopeEntry } from "../../../../protocol/envelope.ts";
import type { DecodedEnvelope } from "../../../envelope.ts";
import { decodeEnvelope } from "../../../envelope.ts";
import type { BackendResult } from "../../../interface.ts";

export type CollectedEntries = Map<number, CollectedEntry>;

export type DispatchOutcome = Except<BackendResult, "timing"> & { slots: number };

export interface CollectedTasks {
	bailed: boolean;
	collected: CollectedEntries;
	taskJobs: Array<Array<number>>;
}

interface CollectedEntry {
	entry: WireEnvelopeEntry;
	gameOutput: string | undefined;
}

interface StealingEnvelope extends DecodedEnvelope {
	gameOutput: string | undefined;
}

export function toDispatchOutcome(
	{ bailed, collected, taskJobs }: CollectedTasks,
	slots: number,
): DispatchOutcome {
	const rawResults = Array.from(
		collected.values(),
		({ entry: { jobIndex, ...entry }, gameOutput }) => {
			return { entry, fallbackGameOutput: gameOutput, jobIndex };
		},
	);
	return { bailed, rawResults, slots, taskJobs };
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
}): Array<number> {
	const jobs: Array<number> = [];
	for (const entry of entries) {
		if (collected.has(entry.jobIndex)) {
			continue;
		}

		collected.set(entry.jobIndex, { entry, gameOutput });
		jobs.push(entry.jobIndex);
	}

	return jobs;
}

export function aggregateEntriesByJob(
	taskEnvelopes: ReadonlyArray<StealingEnvelope>,
): CollectedTasks {
	const collected: CollectedEntries = new Map();
	const taskJobs = taskEnvelopes.map(({ entries, gameOutput }) => {
		return addEntriesToMap({ collected, entries, gameOutput });
	});
	return { bailed: taskEnvelopes.some(({ bailed }) => bailed), collected, taskJobs };
}

function requireJestOutput(result: ScriptResult): string {
	const jestOutput = result.outputs[0];
	if (jestOutput === undefined) {
		throw new Error(`No test results in output. Got: ${JSON.stringify(result.outputs)}`);
	}

	return jestOutput;
}
