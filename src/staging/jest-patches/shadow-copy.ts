import { createHash, randomUUID } from "node:crypto";
import * as path from "node:path";

import type { FileSystem } from "../../file-system/file-system.ts";
import { normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";

const RENAME_ATTEMPTS = 10;
const RENAME_PAUSE_MS = 25;

export interface StampOptions {
	directory: string;
	isRecursive: boolean;
}

export interface WriteOnceOptions {
	fill: (directory: string) => void;
	target: string;
}

export function contentKey(parts: ReadonlyArray<string>): string {
	const digest = createHash("sha256");
	for (const part of parts) {
		digest.update(`${normalizeWindowsPath(part)}\0`);
	}

	return digest.digest("hex").slice(0, 12);
}

export function fileStamps(fileSystem: FileSystem, options: StampOptions): Array<string> {
	const stamps: Array<string> = [];
	const entries = fileSystem.readdirSync(options.directory, { withFileTypes: true });
	for (const entry of entries) {
		const file = path.join(options.directory, entry.name);
		const stats = fileSystem.statSync(file);
		if (!stats.isDirectory()) {
			stamps.push(`${entry.name}\0${String(stats.size)}\0${String(stats.mtimeMs)}`);
		} else if (options.isRecursive) {
			const nested = fileStamps(fileSystem, { directory: file, isRecursive: true });
			stamps.push(...nested.map((stamp) => `${entry.name}/${stamp}`));
		}
	}

	return stamps.toSorted();
}

export function writeOnce(fileSystem: FileSystem, { fill, target }: WriteOnceOptions): void {
	if (fileSystem.existsSync(target)) {
		return;
	}

	const staging = `${target}.${randomUUID()}.tmp`;
	try {
		fill(staging);
		renameWithRetry(fileSystem, { from: staging, to: target });
	} catch (err) {
		fileSystem.rmSync(staging, { force: true, recursive: true });
		if (!fileSystem.existsSync(target)) {
			throw err;
		}
	}
}

function renameWithRetry(fileSystem: FileSystem, { from, to }: { from: string; to: string }): void {
	for (let attempt = 1; ; attempt += 1) {
		try {
			fileSystem.renameSync(from, to);
			return;
		} catch (err) {
			if (attempt === RENAME_ATTEMPTS || fileSystem.existsSync(to)) {
				throw err;
			}

			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_PAUSE_MS);
		}
	}
}
