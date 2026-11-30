import { type Type, type } from "arktype";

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
