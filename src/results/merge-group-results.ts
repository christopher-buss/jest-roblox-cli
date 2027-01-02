import { mergeAttribution } from "../attribution/attribution.ts";
import type { ExecuteResult } from "../executor/executor-types.ts";
import { parseGameOutput } from "../game-output/game-output.ts";
import { mergeProjectResults } from "./merge.ts";

export function mergeFileGroupResults(results: Array<ExecuteResult>): ExecuteResult {
	const gameOutput = results.flatMap((result) => parseGameOutput(result.gameOutput));
	let attribution: ExecuteResult["attribution"];
	for (const result of results) {
		if (result.attribution !== undefined) {
			attribution =
				attribution === undefined
					? result.attribution
					: mergeAttribution(attribution, result.attribution);
		}
	}

	return {
		...mergeProjectResults(results),
		attribution,
		gameOutput: gameOutput.length === 0 ? undefined : JSON.stringify(gameOutput),
	};
}
