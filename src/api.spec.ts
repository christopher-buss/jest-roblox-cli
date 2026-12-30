import { describe, it } from "vitest";

import * as entry from "./api.ts";

describe("api entry point", () => {
	it("should retain the supported runtime exports", ({ expect }) => {
		expect.assertions(1);

		expect(Object.keys(entry).sort()).toStrictEqual(
			[
				"BUILD_MANIFEST_VERSION",
				"AuthoredCoverageError",
				"CoverageOwnershipError",
				"MANIFEST_VERSION",
				"atomicWrite",
				"runTypecheckAsync",
				"withoutJestFeatureProbes",
				"runProjectsAsync",
				"formatFailure",
				"createStyles",
				"OpenCloudBackend",
				"DEFAULT_CONFIG",
				"buildCoveragePlaceAsync",
				"buildJestArgv",
				"buildManifestSchema",
				"coverageManifestSchema",
				"defineConfig",
				"defineProject",
				"formatJson",
				"formatResult",
				"hashFile",
				"mergeConfig",
				"loadConfig",
				"normalizeRawCoverage",
				"parseCoverageEnvelope",
				"parseVersionedManifest",
				"prepareArtifactsAsync",
				"readBuildManifest",
				"readCoverageManifest",
				"resolveConfig",
				"resolveLayoutProject",
				"resolveRengine",
				"runJestRobloxAsync",
				"runOnceSource",
				"defaultStudioHostTokenFile",
			].sort(),
		);
	});
});
