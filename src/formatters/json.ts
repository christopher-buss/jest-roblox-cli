import * as path from "node:path";

import type { JestResult } from "../types/jest-result-types.ts";
import type { FileSystem } from "../utils/file-system.ts";
import { makeRelative } from "./shared.ts";

export interface WriteJsonFileOptions {
	filePath: string;
	fileSystem: FileSystem;
	result: JestResult;
	rootDir: string;
}

/**
 * Serialize a result as indented JSON.
 * @param result - Result to serialize.
 * @param rootDirectory - Root that test file paths are written relative to;
 *   absent writes them as they are.
 * @returns The JSON text.
 */
export function formatJson(result: JestResult, rootDirectory?: string): string {
	if (rootDirectory === undefined) {
		return JSON.stringify(result, null, 2);
	}

	const testResults = result.testResults.map((file) => {
		return { ...file, testFilePath: makeRelative(file.testFilePath, rootDirectory) };
	});
	return JSON.stringify({ ...result, testResults }, null, 2);
}

export async function writeJsonFileAsync({
	filePath,
	fileSystem,
	result,
	rootDir,
}: WriteJsonFileOptions): Promise<void> {
	const absolutePath = path.resolve(filePath);

	await fileSystem.promises.mkdir(path.dirname(absolutePath), { recursive: true });
	await fileSystem.promises.writeFile(absolutePath, formatJson(result, rootDir), "utf8");
}
