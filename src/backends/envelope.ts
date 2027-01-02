import { type } from "arktype";

import { LuauScriptError } from "../jest-output/luau-script-error.ts";
import { parseJestOutput } from "../jest-output/parser.ts";
import {
	type EnvelopeEntry,
	taskEnvelopeSchema,
	type WireEnvelopeEntry,
} from "../protocol/envelope.ts";
import type { ProjectBackendResult } from "./interface.ts";

export interface DecodedEnvelope {
	bailed: boolean;
	deferred: boolean;
	entries: Array<WireEnvelopeEntry>;
	gameOutputScope?: "batch" | undefined;
}

export interface ProjectResultInput extends EnvelopeEntry {
	readonly fallbackGameOutput: string | undefined;
	readonly gameOutputScope?: "batch" | undefined;
}

export function decodeEnvelope(jestOutput: string): DecodedEnvelope {
	const raw = JSON.parse(jestOutput);
	const envelope = taskEnvelopeSchema(raw);
	if (envelope instanceof type.errors) {
		parseJestOutput(jestOutput);

		throw new Error(`The runner returned no task envelope: ${envelope.summary}`);
	}

	return {
		bailed: envelope.bailed === true,
		deferred: envelope.deferred === true,
		entries: envelope.entries,
		gameOutputScope: envelope.gameOutputScope,
	};
}

export function isEnvelopeDeferred(jestOutput: string): boolean {
	try {
		return decodeEnvelope(jestOutput).deferred;
	} catch {
		return false;
	}
}

export function buildProjectResult({
	bannerOutput,
	fallbackGameOutput,
	gameOutput: entryGameOutput,
	gameOutputScope,
	jestOutput,
}: ProjectResultInput): ProjectBackendResult {
	const gameOutput = entryGameOutput ?? fallbackGameOutput;

	let parsed;
	try {
		parsed = parseJestOutput(jestOutput);
	} catch (err) {
		if (err instanceof LuauScriptError) {
			err.bannerOutput = bannerOutput;
			err.gameOutput = gameOutput;
		}

		throw err;
	}

	return {
		coverageData: parsed.coverageData,
		gameOutput,
		gameOutputScope,
		perTestCoverage: parsed.perTestCoverage,
		result: parsed.result,
		setupMs:
			parsed.setupSeconds !== undefined ? Math.round(parsed.setupSeconds * 1000) : undefined,
		snapshotWrites: parsed.snapshotWrites,
	};
}
