import { type } from "arktype";
import { describe, it } from "vitest";

import packageJsonSource from "../../package.json?raw";
import tsdownConfig from "../../tsdown.config.ts?raw";

const packageJsonSchema = type({
	"+": "ignore",
	"exports": type.Record("string", type.Record("string", "string").or("string")),
	"publishConfig": { "+": "ignore", "exports": type.Record("string", "string") },
});

const packageJson = packageJsonSchema.assert(JSON.parse(packageJsonSource));

function readConditionalExports(): Array<[string, Record<string, string>]> {
	return Object.entries(packageJson.exports).filter(
		(entry): entry is [string, Record<string, string>] => typeof entry[1] === "object",
	);
}

describe("package exports", () => {
	it("should resolve each subpath to the same module from source and from dist", ({ expect }) => {
		expect.assertions(1);

		const stems = readConditionalExports().map(([subpath, conditions]) => {
			return {
				built: packageJson.publishConfig.exports[subpath]!.replace(
					/^\.\/dist\/(.+)\.mjs$/,
					"$1",
				),
				source: conditions["source"]!.replace(/^\.\/src\/(.+)\.ts$/, "$1"),
				subpath,
			};
		});

		expect(stems.filter(({ built, source }) => built !== source)).toStrictEqual([]);
	});

	it("should build every source entry", ({ expect }) => {
		expect.assertions(1);

		const missing = readConditionalExports()
			.map(([, conditions]) => conditions["source"]!.replace(/^\.\/src\/(.+)\.ts$/, "$1"))
			.filter((stem) => !tsdownConfig.includes(`"${stem}"`));

		expect(missing).toStrictEqual([]);
	});

	it("should keep the config entry of this workspace out of the published package", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(packageJson.publishConfig.exports).not.toHaveProperty(["./config"]);
	});
});
