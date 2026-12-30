import { type } from "arktype";

import { isFileNotFound } from "../../file-system/file-not-found.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import { nodeFileSystem } from "../../file-system/file-system.ts";

/**
 * Read result shared by the manifest readers.
 * @template T - Manifest shape on success.
 */
export type ParsedManifest<T> =
	| {
			/** No manifest file exists. */
			kind: "missing";
	  }
	| {
			/** The file does not match the schema. */
			kind: "invalid";
			/** Schema errors, as text. */
			summary: string;
	  }
	| {
			/** The file is not valid JSON. */
			kind: "malformed-json";
	  }
	| {
			/** The manifest passed the version and schema checks. */
			kind: "ok";
			/** The validated manifest. */
			manifest: T;
	  }
	| {
			/** Version the file holds. */
			actual: unknown;
			/** Version the caller reads. */
			expected: number;
			/** The file has another on-disk format version. */
			kind: "version-mismatch";
	  };

export function readUnlessMissing(filePath: string, fileSystem: FileSystem): string | undefined {
	try {
		return fileSystem.readFileSync(filePath, "utf-8");
	} catch (err) {
		if (isFileNotFound(err)) {
			return undefined;
		}

		throw err;
	}
}

/**
 * Reads, classifies, and validates a versioned JSON manifest.
 * @template T - Manifest shape the schema returns.
 * @param options - Expected version, path, filesystem and schema.
 * @returns The validated manifest, or why it was refused.
 * @throws When reading fails for a reason other than a missing file.
 */
export function parseVersionedManifest<T>({
	expectedVersion,
	filePath,
	fileSystem = nodeFileSystem,
	schema,
}: {
	/** On-disk format version the caller reads. */
	expectedVersion: number;
	/** Path of the manifest file. */
	filePath: string;
	/** File system to read from. Defaults to the real one. */
	fileSystem?: FileSystem;
	/** Validates the parsed JSON. */
	schema: (data: JSONValue) => T | type.errors;
}): ParsedManifest<T> {
	const contents = readUnlessMissing(filePath, fileSystem);
	if (contents === undefined) {
		return { kind: "missing" };
	}

	let raw: JSONValue;
	try {
		raw = JSON.parse(contents);
	} catch {
		return { kind: "malformed-json" };
	}

	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return { kind: "invalid", summary: "manifest must be a JSON object" };
	}

	const peeked = raw["version"];
	if (typeof peeked === "number" && peeked !== expectedVersion) {
		return { actual: peeked, expected: expectedVersion, kind: "version-mismatch" };
	}

	const parsed = schema(raw);
	if (parsed instanceof type.errors) {
		return { kind: "invalid", summary: parsed.summary };
	}

	return { kind: "ok", manifest: parsed };
}
