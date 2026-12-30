import process from "node:process";

import type { FileSystem } from "../file-system/file-system.ts";
import { nodeFileSystem } from "../file-system/file-system.ts";
import { nodeRunSeams, type RunSeams } from "./seams.ts";

/** What a run reads and writes through. */
export interface RunEntryOptions {
	/** Where the run reads and writes. Defaults to the real filesystem. */
	fileSystem?: FileSystem;
	/** Host seams the run uses. Defaults to the real ones. */
	seams?: RunSeams;
}

export function readTimingSetting(): boolean {
	return process.env["TIMING"] !== undefined;
}

export function settleRunEntry({
	fileSystem = nodeFileSystem,
	seams = nodeRunSeams(),
}: RunEntryOptions): Required<RunEntryOptions> {
	return {
		fileSystem,
		seams: {
			...seams,
			mapCoverage: (options) => seams.mapCoverage({ fileSystem, ...options }),
		},
	};
}
