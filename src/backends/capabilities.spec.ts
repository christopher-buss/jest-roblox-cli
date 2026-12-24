import { describe, it } from "vitest";

import { BACKEND_CAPABILITIES } from "./capabilities.ts";

describe("backend capabilities", () => {
	it.for(["open-cloud", "r-engine", "studio-cli", "studio-mcp"] as const)(
		"should open the built place on %s, unlike the attached studio",
		(kind, { expect }) => {
			expect.assertions(2);

			expect(BACKEND_CAPABILITIES[kind].opensPlaceFile).toBeTrue();
			expect(BACKEND_CAPABILITIES.studio.opensPlaceFile).toBeFalse();
		},
	);

	it("should refuse on studio-mcp the runs that studio-cli accepts", ({ expect }) => {
		expect.assertions(2);

		expect(Object.keys(BACKEND_CAPABILITIES["studio-cli"])).toStrictEqual(["opensPlaceFile"]);
		expect(Object.keys(BACKEND_CAPABILITIES["studio-mcp"])).toStrictEqual([
			"opensPlaceFile",
			"vmParallelRefusal",
			"workspaceRefusal",
		]);
	});
});
