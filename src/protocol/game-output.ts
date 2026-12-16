import { type Type, type } from "arktype";

export const GAME_OUTPUT_FLUSH_PREFIX = "__JEST_ROBLOX_GAME_OUTPUT_FLUSH__:";

export interface GameOutputEntry {
	message: string;
	messageType: number;
	timestamp: number;
}

export const gameOutputEntriesSchema: Type<Array<GameOutputEntry>> = type({
	message: "string",
	messageType: "number",
	timestamp: "number",
}).array();

export function isGameOutputFlushMarker(line: string): boolean {
	return line.includes(GAME_OUTPUT_FLUSH_PREFIX);
}
