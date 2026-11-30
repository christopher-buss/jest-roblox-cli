import * as path from "node:path";

import { normalizeWindowsPath } from "../utils/normalize-windows-path.ts";

export function resolveSourcePath(source: string, sourceMapDirectory: string): string {
	// `mapper.ts` and `instrument-universe.ts` must share this; do not copy it.
	const normalized = normalizeWindowsPath(source);
	if (!normalized.startsWith("..")) {
		return normalized;
	}

	return path.posix.normalize(path.posix.join(sourceMapDirectory, normalized));
}
