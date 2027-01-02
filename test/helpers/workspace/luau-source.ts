import fs from "node:fs";
import path from "node:path";

export const LUAU_DIRECTORY = path.join(import.meta.dirname, "../../../luau");

const RELATIVE_REQUIRE_PATTERN = /require\("(\.\.?\/[^"]+)"\)/g;

export function readLuauModule(relativePath: string): string {
	return fs.readFileSync(path.join(LUAU_DIRECTORY, relativePath), "utf-8");
}

export function inlineModule(source: string): string {
	return `(function()\n${source}\nend)()`;
}

export function readLuauTree(relativePath: string, stubbed: ReadonlySet<string>): string {
	const directory = path.posix.dirname(relativePath);
	return readLuauModule(relativePath).replace(
		RELATIVE_REQUIRE_PATTERN,
		(call, request: unknown) => {
			const target = String(request);
			if (stubbed.has(path.posix.basename(target))) {
				return call;
			}

			const dependency = path.posix.join(directory, `${target}.luau`);
			return inlineModule(readLuauTree(dependency, stubbed));
		},
	);
}
