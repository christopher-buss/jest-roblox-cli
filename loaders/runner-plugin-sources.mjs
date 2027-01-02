import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const RUNNER_PLUGIN_SOURCES_ID = "virtual:runner-plugin-sources";

const PACKAGE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const ROOTS = [
	"plugin/plugin.project.json",
	"plugin/src/test-in-run-mode.server.luau",
	"plugin/host",
	"luau",
];

export function buildRunnerPluginSourcesModule() {
	const sources = ROOTS.flatMap((root) => readTree(path.join(PACKAGE_ROOT, root), root));
	return `export default ${JSON.stringify(sources)};`;
}

function readTree(source, target) {
	if (statSync(source).isDirectory()) {
		return readdirSync(source)
			.toSorted()
			.flatMap((name) => readTree(path.join(source, name), path.posix.join(target, name)));
	}

	return [{ path: target, text: readFileSync(source, "utf-8") }];
}
