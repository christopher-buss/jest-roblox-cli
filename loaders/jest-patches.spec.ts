import { type } from "arktype";
import { describe, it } from "vitest";

import { buildJestPatchesModule, JEST_PATCHES_ID } from "./jest-patches.mjs";

const patchesSchema = type({ path: "string", text: "string" }).array();

function buildPaths(): Array<string> {
	const source = buildJestPatchesModule();
	const literal = source.replace(/^export default /, "").replace(/;\n?$/, "");
	return patchesSchema.assert(JSON.parse(literal)).map((file) => file.path);
}

describe("jest patches module", () => {
	it("should be named for the specifier the source imports", ({ expect }) => {
		expect.assertions(1);

		expect(JEST_PATCHES_ID).toBe("virtual:jest-patches");
	});

	it("should carry exactly the package's Jest Patches by their path inside patches/", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(buildPaths()).toStrictEqual([
			"@rbxts-js/expect/expect@3.21.0-ts.2.patch",
			"@rbxts-js/jest-circus/jest-circus@3.21.0-ts.2.patch",
			"@rbxts-js/jest-console/jest-console@3.21.0-ts.2.patch",
			"@rbxts-js/jest-diff/jest-diff@3.21.0-ts.3.patch",
			"@rbxts-js/jest-each/jest-each@3.21.0-ts.2.patch",
			"@rbxts-js/jest-mock/jest-mock@3.21.0-ts.2.patch",
			"@rbxts-js/jest-runner/jest-runner@3.21.0-ts.2.patch",
			"@rbxts-js/jest-runtime/jest-runtime@3.21.0-ts.2.patch",
			"@rbxts-js/jest-util/jest-util@3.21.0-ts.2.patch",
			"@rbxts-js/luau-regexp/luau-regexp@0.3.0-ts.1.patch",
			"@rbxts-js/timers/timers@1.2.5-ts.1.patch",
		]);
	});
});
