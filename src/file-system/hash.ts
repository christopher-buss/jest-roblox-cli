import type buffer from "node:buffer";
import { createHash } from "node:crypto";

import type { FileSystem } from "./file-system.ts";
import { nodeFileSystem } from "./file-system.ts";

export function hashBuffer(data: buffer.Buffer): string {
	return createHash("sha256").update(data).digest("hex");
}

export function hashString(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

/**
 * SHA-256 of a file's raw bytes.
 * @param filePath - The file to digest.
 * @param fileSystem - Where to read it from.
 * @returns The hex digest.
 */
export function hashFile(filePath: string, fileSystem: FileSystem = nodeFileSystem): string {
	return hashBuffer(fileSystem.readFileSync(filePath));
}

export async function hashFileAsync(
	filePath: string,
	fileSystem: FileSystem = nodeFileSystem,
): Promise<string> {
	return hashBuffer(await fileSystem.promises.readFile(filePath));
}
