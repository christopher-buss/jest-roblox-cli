import { describe, it } from "vitest";

import * as entry from "./index.ts";

describe("package root entry", () => {
	it("should retain the supported runtime exports", ({ expect }) => {
		expect.assertions(1);

		expect(Object.keys(entry).sort()).toStrictEqual(
			[
				"BUILD_MANIFEST_VERSION",
				"AuthoredCoverageError",
				"CoverageOwnershipError",
				"MANIFEST_VERSION",
				"atomicWrite",
				"buildManifestSchema",
				"coverageManifestSchema",
				"defaultStudioHostTokenFile",
				"defineConfig",
				"defineProject",
				"hashFile",
				"mergeConfig",
				"parseVersionedManifest",
				"readBuildManifest",
				"readCoverageManifest",
				"withoutJestFeatureProbes",
			].sort(),
		);
	});
});
