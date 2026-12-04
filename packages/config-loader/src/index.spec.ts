import { describe, it } from "vitest";

import * as configLoader from "./index.ts";

describe("package interface", () => {
	it("should expose the loader, the merge rule and the Luau config types", ({ expect }) => {
		expect.assertions(1);

		expect(Object.keys(configLoader).toSorted()).toStrictEqual([
			"CONFIG_EXTENSIONS",
			"TYPEDEFS_FOLDER",
			"ensureLuauConfigTypes",
			"loadConfigAsync",
			"loadConfigListAsync",
			"mergeLayers",
			"renderLuauConfigTypes",
			"writeLuauConfigTypes",
		]);
	});
});
