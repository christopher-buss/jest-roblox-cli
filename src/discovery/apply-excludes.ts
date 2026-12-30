import { matchesGlobPattern } from "../paths/glob.ts";

export function applyExcludes(
	files: Array<string>,
	excludeGlobs: Array<string> | undefined,
): Array<string> {
	if (excludeGlobs === undefined || excludeGlobs.length === 0) {
		return files;
	}

	return files.filter((file) => {
		return excludeGlobs.every((pattern) => !matchesGlobPattern(file, pattern));
	});
}
