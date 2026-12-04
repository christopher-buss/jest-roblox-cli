import { SUPPORTED_EXTENSIONS } from "c12";
import { describe, it } from "vitest";

import { CONFIG_EXTENSIONS } from "./config-files.ts";

describe("the config file extensions", () => {
	it("should list every extension c12 loads, then luau", ({ expect }) => {
		expect.assertions(1);

		expect<ReadonlyArray<string>>(CONFIG_EXTENSIONS).toStrictEqual([
			...SUPPORTED_EXTENSIONS.map((extension) => extension.slice(1)),
			"luau",
		]);
	});
});
