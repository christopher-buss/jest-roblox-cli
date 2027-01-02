import { type } from "arktype";
import type { CoverageOptions } from "vitest/node";

/** A node the v8 coverage provider offers to `coverage.ignoreNode`. */
export type CoverageNode = Parameters<NonNullable<CoverageOptions["ignoreNode"]>>[0];

/**
 * A v8 `coverage.ignoreNode` filter that drops `if (import.meta.main)` blocks.
 *
 * Such a block runs only when Node starts the file directly, never under a
 * test, so it would otherwise count as uncovered.
 *
 * @param node - The node the v8 provider is about to count.
 * @returns `"ignore-this-and-nested-nodes"` for the block, else `false`.
 */
export function ignoreEntryPoint(node: CoverageNode): "ignore-this-and-nested-nodes" | false {
	if (
		node.type !== "IfStatement" ||
		node.test.type !== "MemberExpression" ||
		node.test.computed
	) {
		return false;
	}

	const { object, property } = node.test;
	if (property.type !== "Identifier" || property.name !== "main") {
		return false;
	}

	const isImportMeta =
		object.type === "MetaProperty"
			? object.meta.name === "import"
			: object.type === "Identifier" && object.name === "__vite_ssr_import_meta__";
	return isImportMeta ? "ignore-this-and-nested-nodes" : false;
}

const HELPER_FOLDER = /^\.\/(test\/helpers\/[^/]+)\//;

const manifestSchema = type({
	"+": "ignore",
	"exports?": {
		"[string]": type("string").or({ "+": "ignore", "source?": "string" }),
	},
});

/**
 * Lists the `test/helpers/<tier>` folders a package exports, so coverage and
 * mutation hold them to the `src/` bar.
 *
 * @param text - Contents of the package's `package.json`.
 * @param source - Where `text` came from, named in the error.
 * @returns Each exported helper folder once, from the package root.
 */
export function parseHelperFolders(text: string, source: string): Array<string> {
	const manifest = manifestSchema(JSON.parse(text));
	if (manifest instanceof type.errors) {
		throw new Error(`Invalid manifest ${source}: ${manifest.summary}`);
	}

	const folders = Object.values(manifest.exports ?? {}).flatMap((target) => {
		const entry = typeof target === "string" ? target : target.source;
		const folder = entry === undefined ? undefined : HELPER_FOLDER.exec(entry)?.[1];
		return folder === undefined ? [] : [folder];
	});
	return [...new Set(folders)];
}
