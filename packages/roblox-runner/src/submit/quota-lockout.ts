import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

/** The file operations the lockout record needs; `node:fs` satisfies it. */
export interface QuotaLockoutFileSystem {
	/** Creates a folder and its parents. */
	mkdirSync: (directory: string, options: RecursiveOption) => unknown;
	/** Reads a text file; throws when it is missing. */
	readFileSync: (filePath: string, encoding: "utf8") => string;
	/** Moves a file over another in one step. */
	renameSync: (from: string, to: string) => void;
	/** Deletes a file if it exists. */
	rmSync: (filePath: string, options: ForceOption) => void;
	/** Writes a text file. */
	writeFileSync: (filePath: string, data: string) => void;
}

/** Where one machine remembers task-create quota refusals. */
export interface QuotaLockoutStore {
	/** Folder that holds one record per API key hash. */
	readonly directory: string;
	/** File operations on the disk that holds `directory`. */
	readonly fileSystem: QuotaLockoutFileSystem;
}

/** A lockout record store bound to the API key whose refusals it keeps. */
export interface QuotaLockoutScope {
	/** The key the refusals apply to; only its hash reaches the disk. */
	readonly apiKey: string;
	/** Where the refusals are recorded. */
	readonly store: QuotaLockoutStore;
}

/** A quota refusal that is still in force. */
export interface ActiveQuotaLockout {
	/** The record file; deleting it lifts the lockout. */
	readonly recordPath: string;
	/** Whole seconds until `unlockTime`, rounded up. */
	readonly retryAfterSeconds: number;
	/** When the refusal ends, as an ISO timestamp. */
	readonly unlockTime: string;
}

/** A task-create quota refusal to remember. */
export interface QuotaRefusal {
	/** The key the refusal applies to; only its hash reaches the disk. */
	readonly apiKey: string;
	/** When the refusal ends, as an ISO timestamp. */
	readonly unlockTime: string;
}

/** Asks `mkdirSync` to create parent folders too. */
interface RecursiveOption {
	/** Always `true`. */
	readonly recursive: true;
}

/** Asks `rmSync` not to throw for a missing file. */
interface ForceOption {
	/** Always `true`. */
	readonly force: true;
}

/**
 * Reads the refusal recorded for an API key.
 *
 * @param store - The record folder.
 * @param apiKey - The key the refusal applies to.
 * @returns The refusal, or `undefined` when there is none, it has expired, or
 *   the record cannot be read.
 */
export function readQuotaLockout(
	store: QuotaLockoutStore,
	apiKey: string,
): ActiveQuotaLockout | undefined {
	const unlockMs = readUnlockMs(store, apiKey);
	const remainingMs = unlockMs - Date.now();
	if (Number.isNaN(remainingMs) || remainingMs <= 0) {
		return undefined;
	}

	const unlock = new Date(unlockMs);
	return {
		recordPath: recordPath(store.directory, apiKey),
		retryAfterSeconds: Math.ceil(remainingMs / 1000),
		unlockTime: unlock.toISOString(),
	};
}

/**
 * Records that the quota refuses task creates for an API key until a time. A
 * later unlock time already on record wins. Never throws: a record that
 * cannot be written is dropped.
 *
 * @param store - The record folder.
 * @param refusal - The key and the time the refusal ends.
 */
export function recordQuotaLockout(
	store: QuotaLockoutStore,
	{ apiKey, unlockTime }: QuotaRefusal,
): void {
	if (Date.parse(unlockTime) <= readUnlockMs(store, apiKey)) {
		return;
	}

	const { fileSystem } = store;
	const target = recordPath(store.directory, apiKey);
	const temporary = `${target}.${randomUUID()}.tmp`;
	try {
		fileSystem.mkdirSync(store.directory, { recursive: true });
		fileSystem.writeFileSync(temporary, JSON.stringify({ unlockTime }));
		fileSystem.renameSync(temporary, target);
	} catch {
		removeQuietly(fileSystem, temporary);
	}
}

function recordPath(directory: string, apiKey: string): string {
	const digest = createHash("sha256").update(apiKey).digest("hex").slice(0, 32);
	return path.join(directory, `${digest}.json`);
}

function isLockoutRecord(value: JSONValue): value is { unlockTime: string } {
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		typeof value["unlockTime"] === "string"
	);
}

function readUnlockMs(store: QuotaLockoutStore, apiKey: string): number {
	let record: JSONValue;
	try {
		record = JSON.parse(
			store.fileSystem.readFileSync(recordPath(store.directory, apiKey), "utf8"),
		);
	} catch {
		return -Infinity;
	}

	return isLockoutRecord(record) ? Date.parse(record.unlockTime) : -Infinity;
}

function removeQuietly(fileSystem: QuotaLockoutFileSystem, filePath: string): void {
	try {
		fileSystem.rmSync(filePath, { force: true });
	} catch {
		// Best-effort: the quota error must still reach the caller.
	}
}
