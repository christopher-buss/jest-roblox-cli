import { type Type, type } from "arktype";

import type { RunnerAbandon, RunnerErrorCode, RunnerPhase } from "./runner/runner-error.ts";

export const BATCH_GAME_OUTPUT_SCOPE = "batch";

/** One package or project entry from a task's return envelope. */
export interface EnvelopeEntry {
	/** Banner text Jest printed before its results. */
	bannerOutput?: string | undefined;
	/** Game output captured while the entry ran. */
	gameOutput?: string | undefined;
	/** Raw Jest JSON output for the entry. */
	jestOutput: string;
}

export interface WireEnvelopeEntry extends EnvelopeEntry {
	jobIndex: number;
	timedOut?: boolean | undefined;
}

export interface TaskEnvelope {
	bailed?: boolean;
	deferred?: boolean;
	entries: Array<WireEnvelopeEntry>;
	gameOutputScope?: typeof BATCH_GAME_OUTPUT_SCOPE;
}

export const taskEnvelopeSchema: Type<TaskEnvelope> = type({
	"bailed?": "boolean",
	"deferred?": "boolean",
	"entries": type({
		"bannerOutput?": "string",
		"gameOutput?": "string",
		"jestOutput": "string",
		"jobIndex": "number.integer >= 0",
		"timedOut?": "boolean",
	}).array(),
	"gameOutputScope?": "'batch'",
});

export interface FailureRunnerFields {
	abandon?: RunnerAbandon;
	captureInstalled?: boolean;
	code?: RunnerErrorCode;
	phase?: RunnerPhase;
}

export function encodeRunFailure(err: string, runner?: FailureRunnerFields): string {
	return JSON.stringify({ err, runner, success: false });
}

export function luauRunFailure(errorExpression: string): string {
	return `{ err = ${errorExpression}, success = false }`;
}

export const ENTRY_KEY_SEPARATOR = "::";

export function entryKey(packageName: string, project: string): string {
	return `${packageName}${ENTRY_KEY_SEPARATOR}${project}`;
}
