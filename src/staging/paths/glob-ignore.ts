import type { RojoTreeNode } from "@isentinel/rojo-utils";

import { isString } from "remeda";

import { normalizeWindowsPath } from "../../paths/normalize-windows-path.ts";
import { compileGlobs } from "../../paths/picomatch-cache.ts";

const DRIVE_LETTER = /^[A-Za-z]:/;
export function readGlobIgnorePaths({
	globIgnorePaths: value,
}: JSONObject | RojoTreeNode): Array<string> {
	return Array.isArray(value) ? value.filter(isString) : [];
}

export function readDeclaredGlobIgnorePaths(raw: JSONObject): Array<string> | undefined {
	return Array.isArray(raw["globIgnorePaths"]) ? readGlobIgnorePaths(raw) : undefined;
}

export function withReplacedConfigs(
	declared: Array<string> | undefined,
	replacedConfigs: ReadonlyArray<string>,
): Array<string> | undefined {
	if (replacedConfigs.length === 0) {
		return declared;
	}

	return [...new Set([...(declared ?? []), ...replacedConfigs])];
}

export function createIgnoreMatcher(
	patterns: ReadonlyArray<string>,
): (absolutePath: string) => boolean {
	if (patterns.length === 0) {
		return neverIgnored;
	}

	const match = compileGlobs(patterns, { dot: true });
	return (absolutePath) => {
		const normalized = normalizeWindowsPath(absolutePath);
		return match(normalized) || match(normalized.replace(DRIVE_LETTER, ""));
	};
}

function neverIgnored(): boolean {
	return false;
}
