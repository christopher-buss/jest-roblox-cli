import * as path from "node:path";

import type { FileSystem } from "../file-system/file-system.ts";
import { measureTimingBreakdown } from "../host-time/duration-breakdown.ts";
import type { JestResult } from "../types/jest-result-types.ts";
import type { TimingResult } from "../types/timing-types.ts";
import { makeRelative } from "./shared.ts";

export interface WriteJsonFileOptions {
	filePath: string;
	fileSystem: FileSystem;
	result: JestResult;
	rootDir: string;
	timing: TimingResult | undefined;
}

/** Options for {@link formatJson}. */
export interface FormatJsonOptions {
	/**
	 * Root that test file paths are written relative to; absent writes them as
	 * they are.
	 */
	rootDir?: string | undefined;
	/**
	 * The run's timing; when given, the output adds a `timing` key holding the
	 * `TimingBreakdown` the console `Duration` line shows.
	 */
	timing?: TimingResult | undefined;
}

/**
 * Serialize a result as indented JSON.
 * @param result - Result to serialize.
 * @param options - Path root and run timing.
 * @returns The JSON text.
 */
export function formatJson(
	result: JestResult,
	{ rootDir, timing }: FormatJsonOptions = {},
): string {
	const testResults =
		rootDir === undefined
			? result.testResults
			: result.testResults.map((file) => {
					return {
						...file,
						testFilePath: makeRelative(file.testFilePath, rootDir),
					};
				});
	const output =
		timing === undefined
			? { ...result, testResults }
			: {
					...result,
					testResults,
					timing: measureTimingBreakdown(timing, result),
				};
	return JSON.stringify(output, null, 2);
}

export async function writeJsonFileAsync({
	filePath,
	fileSystem,
	result,
	rootDir,
	timing,
}: WriteJsonFileOptions): Promise<void> {
	const absolutePath = path.resolve(filePath);

	await fileSystem.promises.mkdir(path.dirname(absolutePath), { recursive: true });
	await fileSystem.promises.writeFile(
		absolutePath,
		formatJson(result, { rootDir, timing }),
		"utf8",
	);
}
