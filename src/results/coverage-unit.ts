import type { CoverageReporter } from "../config/config-types.ts";
import type { ResolvedConfig } from "../config/resolved-config.ts";
import {
	filterCoverageUniverse,
	narrowCoverageToFiles,
} from "../coverage-data/coverage-universe.ts";
import type { CoverageManifest } from "../coverage-data/manifest/manifest.ts";
import type { RawCoverageData } from "../coverage-data/raw-coverage.ts";
import type { CoverageMapper } from "../coverage-report/mapper/mapper.ts";
import type { RunCoverage } from "./run-result-types.ts";

const EMPTY_DATA_NOTICE =
	"Warning: coverage data was empty. The Rojo project may point at uninstrumented source";
const NO_MANIFEST_NOTICE = "Warning: Coverage manifest not found, skipping TS mapping";

export interface CoverageUnitSettings {
	collectCoverageFrom?: Array<string> | undefined;
	coverageDirectory: string;
	coveragePathIgnorePatterns?: Array<string> | undefined;
	coverageReporters: Array<CoverageReporter>;
	coverageThreshold?: ResolvedConfig["coverageThreshold"] | undefined;
	rootDir: string;
}

export interface CoverageUnitInput {
	changedFiles?: ReadonlyArray<string> | undefined;
	coverageData: RawCoverageData | undefined;
	label?: string | undefined;
	manifest: CoverageManifest | undefined;
	mapCoverage: CoverageMapper;
	settings: CoverageUnitSettings;
}

export function toCoverageUnit({
	changedFiles,
	coverageData,
	label,
	manifest,
	mapCoverage,
	settings,
}: CoverageUnitInput): RunCoverage {
	const suffix = label === undefined ? "" : ` (${label})`;
	if (coverageData === undefined) {
		return { notice: `${EMPTY_DATA_NOTICE}${suffix}`, units: [] };
	}

	if (manifest === undefined) {
		return { notice: `${NO_MANIFEST_NOTICE}${suffix}`, units: [] };
	}

	const universe = filterCoverageUniverse(mapCoverage({ coverageData, manifest }), {
		ignore: settings.coveragePathIgnorePatterns,
		include: settings.collectCoverageFrom,
		rootDir: settings.rootDir,
	});
	return {
		units: [
			{
				coverageDirectory: settings.coverageDirectory,
				coverageThreshold: settings.coverageThreshold,
				label,
				reporters: settings.coverageReporters,
				universe:
					changedFiles === undefined
						? universe
						: narrowCoverageToFiles({ files: changedFiles, mapped: universe }),
			},
		],
	};
}
