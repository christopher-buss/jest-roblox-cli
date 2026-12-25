import { describe, it } from "vitest";

import * as entry from "./config.ts";

describe("config entry", () => {
	it("should export only the config functions", ({ expect }) => {
		expect.assertions(1);

		expect(Object.keys(entry).sort()).toStrictEqual(["defineConfig", "mergeConfig"]);
	});
});
