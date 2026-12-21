import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const JEST_PATCHES_ID = "virtual:jest-patches";

const PATCHES_ROOT = path.join(
	path.dirname(path.dirname(fileURLToPath(import.meta.url))),
	"patches",
);

const JEST_SCOPE = "@rbxts-js";

export function buildJestPatchesModule() {
	const patches = readdirSync(path.join(PATCHES_ROOT, JEST_SCOPE))
		.flatMap((name) => {
			return readdirSync(path.join(PATCHES_ROOT, JEST_SCOPE, name))
				.filter((file) => file.endsWith(".patch"))
				.map((file) => `${JEST_SCOPE}/${name}/${file}`);
		})
		.toSorted()
		.map((entry) => {
			return { path: entry, text: readFileSync(path.join(PATCHES_ROOT, entry), "utf-8") };
		});
	return `export default ${JSON.stringify(patches)};`;
}
