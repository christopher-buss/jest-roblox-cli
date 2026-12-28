import { withoutWhitespace } from "@isentinel/dev-vitest-utils";

import { describe, it } from "vitest";

import committed from "../../luau/types/config.luau";
import { renderConfigTypes } from "../../scripts/luau-config-types.ts";

const RENDERED = renderConfigTypes();

describe(renderConfigTypes, () => {
	it("should match the committed module; run scripts/write-luau-config-types.run.ts if not", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(withoutWhitespace(committed)).toBe(withoutWhitespace(RENDERED));
	});

	it("should name the types a config author refers to", ({ expect }) => {
		expect.assertions(3);

		expect(RENDERED).toContain('export type Backend = "auto" | ');
		expect(RENDERED).toContain("\tprojects: ({ string | InlineProjectConfig } | ");
		expect(RENDERED).toContain("\tdisplayName: string | DisplayName,\n");
	});
});
