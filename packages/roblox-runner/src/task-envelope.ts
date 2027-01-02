import type {
	CompleteTask,
	SubmitAtHeadParameters,
	SubmitAtVersionParameters,
} from "@bedrock-rbx/ocale/luau-execution";

import type { RunnerCredentials, ScriptResult } from "./runner-types.ts";

interface TaskParametersInput {
	readonly credentials: RunnerCredentials;
	readonly placeVersion: number | undefined;
	readonly script: string;
	readonly timeoutSeconds: number;
}

export function completedResult(task: CompleteTask, startTime: number): ScriptResult {
	return {
		durationMs: Date.now() - startTime,
		outputs: task.output.results.map(coerceOutputToString),
		terminalTask: {
			ref: { sessionId: task.ref.sessionId, taskId: task.ref.taskId },
			state: task.state,
		},
	};
}

export function buildTaskParameters({
	credentials,
	placeVersion,
	script,
	timeoutSeconds,
}: TaskParametersInput): SubmitAtHeadParameters | SubmitAtVersionParameters {
	const base = {
		placeId: credentials.placeId,
		script,
		timeoutSeconds,
		universeId: credentials.universeId,
	};
	return placeVersion === undefined ? base : { ...base, versionId: String(placeVersion) };
}

function coerceOutputToString(value: JSONValue): string {
	if (typeof value === "string") {
		return value;
	}

	return JSON.stringify(value);
}
