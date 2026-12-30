import type { PosixRoot } from "../../paths/normalize-windows-path.ts";
import { isWithinRoot } from "../../paths/normalize-windows-path.ts";

export interface PathRedirect {
	from: PosixRoot;
	to: string;
}

export function redirectPath(
	target: string,
	redirects: ReadonlyArray<PathRedirect>,
): string | undefined {
	for (const redirect of redirects) {
		if (isWithinRoot(target, redirect.from)) {
			return redirect.to + target.slice(redirect.from.length);
		}
	}

	return undefined;
}
