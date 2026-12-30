import * as path from "node:path";

import type { PosixRoot } from "../../paths/normalize-windows-path.ts";
import { normalizeWindowsPath, toPosixRoot } from "../../paths/normalize-windows-path.ts";
import type { PathRedirect } from "../../staging/paths/path-redirect.ts";

/** One source root and the instrumented shadow tree standing in for it. */
export interface CoverageRoot {
	/** The source root, in the one spelling `toPosixRoot` gives it. */
	luauRoot: PosixRoot;
	/** Path of the shadow directory, absolute or relocated. */
	shadowDir: string;
}

export function toPathRedirects(
	packageDirectory: string,
	roots: ReadonlyArray<CoverageRoot>,
): Array<PathRedirect> {
	return roots.map((root) => {
		return {
			from: toPosixRoot(path.resolve(packageDirectory, root.luauRoot)),
			to: normalizeWindowsPath(root.shadowDir),
		};
	});
}
