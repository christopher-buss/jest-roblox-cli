import { readTypeDocumentation } from "@isentinel/config-loader/scripts/read-type-documentation";

import path from "node:path";
import { describe, it } from "vitest";

import { fixture } from "#test/helpers/integration/fixture.ts";

const BASE = [
	"/** Settings both shapes share. */",
	"export interface Shared {",
	"\t/**",
	"\t * Globs to skip.",
	"\t *",
	"\t * Joins the default list.",
	"\t */",
	"\tignore?: Array<string>;",
	"}",
	"",
	"/** Where tests run. */",
	'export type BackendName = "lute" | "studio";',
	"",
].join("\n");

const CONFIG = [
	'import type { BackendName, Shared } from "./base.ts";',
	"",
	"/** Root settings; see {@link Shared}. */",
	"export interface Config extends Shared {",
	"\t/** The backend. */",
	"\tbackend?: BackendName;",
	"\t/** Coverage limits. */",
	"\tlimits?: {",
	"\t\t/** Least line coverage. */",
	"\t\tlines?: number;",
	"\t};",
	"\tundocumented?: string;",
	"}",
	"",
].join("\n");

function readFixture(types: ReadonlyMap<string, string>): Map<string, string> {
	const directory = fixture({ "base.ts": BASE, "config.ts": CONFIG });
	return readTypeDocumentation({ file: path.join(directory, "config.ts"), types });
}

describe(readTypeDocumentation, () => {
	it("should read the JSDoc of a type and of each property, inherited ones too", ({ expect }) => {
		expect.assertions(1);

		const documentation = readFixture(new Map([["Config", "Config"]]));

		expect(Object.fromEntries(documentation)).toStrictEqual({
			"Config": "Root settings; see `Shared`.",
			"Config.backend": "The backend.",
			"Config.ignore": "Globs to skip.\n\nJoins the default list.",
			"Config.limits": "Coverage limits.",
		});
	});

	it("should read an imported type and the type of a property under the Luau name", ({
		expect,
	}) => {
		expect.assertions(1);

		const documentation = readFixture(
			new Map([
				["Backend", "BackendName"],
				["Limits", "Config.limits"],
			]),
		);

		expect(Object.fromEntries(documentation)).toStrictEqual({
			"Backend": "Where tests run.",
			"Limits": "Coverage limits.",
			"Limits.lines": "Least line coverage.",
		});
	});

	it("should refuse a type or property the file does not hold", ({ expect }) => {
		expect.assertions(2);

		expect(() => readFixture(new Map([["Gone", "Gone"]]))).toThrow("No type Gone in ");
		expect(() => readFixture(new Map([["Lost", "Config.lost"]]))).toThrow(
			"No property lost in Config.lost",
		);
	});
});
