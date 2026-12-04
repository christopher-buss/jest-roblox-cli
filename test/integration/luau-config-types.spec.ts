import { withoutWhitespace } from "@isentinel/dev-vitest-utils";

import { describe, it } from "vitest";

import committed from "../../luau/types/config.luau";
import { renderConfigTypes } from "../../scripts/luau-config-types.ts";

describe(renderConfigTypes, () => {
	it("should match the committed module; run scripts/write-luau-config-types.run.ts if not", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(withoutWhitespace(committed)).toBe(withoutWhitespace(renderConfigTypes()));
	});

	it("should name the types a config author refers to", ({ expect }) => {
		expect.assertions(3);

		const source = renderConfigTypes();

		expect(source).toContain('export type Backend = "auto" | ');
		expect(source).toContain("\tprojects: ({ string | InlineProjectConfig } | ");
		expect(source).toContain("\tdisplayName: string | DisplayName,\n");
	});
});
