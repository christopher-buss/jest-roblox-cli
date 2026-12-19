import type { ResolvedConfig } from "./resolved-config.ts";

/** The resolved settings one shadow tree is instrumented under. */
export type CoverageSettings = Pick<
	ResolvedConfig,
	| "collectCoverageFrom"
	| "coverageCache"
	| "coverageCopyIgnorePatterns"
	| "coverageOwnership"
	| "coveragePathIgnorePatterns"
	| "rootDir"
>;

export function pickCoverageSettings(config: ResolvedConfig): CoverageSettings {
	return {
		collectCoverageFrom: config.collectCoverageFrom,
		coverageCache: config.coverageCache,
		coverageCopyIgnorePatterns: config.coverageCopyIgnorePatterns,
		coverageOwnership: config.coverageOwnership,
		coveragePathIgnorePatterns: config.coveragePathIgnorePatterns,
		rootDir: config.rootDir,
	};
}
