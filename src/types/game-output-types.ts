import type { GameOutputEntry } from "../protocol/game-output.ts";

export interface PackageGameOutput {
	entries: Array<GameOutputEntry>;
	package?: string;
	project: string;
	scope?: "batch";
}
