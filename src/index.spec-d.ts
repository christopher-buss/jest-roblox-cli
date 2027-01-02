import { describe, expectTypeOf, it } from "vitest";

import {
	type AuthoredCoverageError,
	type AuthoredCoverageIssue,
	type BuildFileEvidence,
	type Config,
	type ConfigInput,
	type CoverageFileOwnership,
	type CoverageOwnership,
	type CoverageOwnershipError,
	defineConfig,
	defineProject,
	type GapTally,
	type GeneratedFileOwnership,
	mergeConfig,
	type NativeFileOwnership,
	type OwnershipIssue,
	type ResolvedConfig,
	withoutJestFeatureProbes,
} from "./index.ts";
import * as source from "./index.ts";

describe("package root entry types", () => {
	it("should take and return a gap tally in withoutJestFeatureProbes", () => {
		expectTypeOf(withoutJestFeatureProbes).parameter(0).toEqualTypeOf<GapTally>();
		expectTypeOf(withoutJestFeatureProbes).returns.toEqualTypeOf<Record<string, number>>();
	});

	it("should type a config file's default export through defineConfig", () => {
		expectTypeOf(defineConfig).parameter(0).toEqualTypeOf<ConfigInput>();
		expectTypeOf(defineConfig).returns.toEqualTypeOf<ConfigInput>();
	});

	it("should resolve the user's place file to a required one", () => {
		expectTypeOf<Config["placeFile"]>().toExtend<string | undefined>();
		expectTypeOf<ResolvedConfig["placeFile"]>().toBeString();
	});

	it("should take a coverage ownership declaration under test", () => {
		expectTypeOf<NonNullable<Config["test"]>["coverageOwnership"]>().toEqualTypeOf<
			CoverageOwnership | undefined
		>();
		expectTypeOf<CoverageFileOwnership>().toEqualTypeOf<
			GeneratedFileOwnership | NativeFileOwnership
		>();
		expectTypeOf<GeneratedFileOwnership["sourceMap"]>().toEqualTypeOf<BuildFileEvidence>();
		expectTypeOf<CoverageOwnership["issues"]>().toEqualTypeOf<
			Array<OwnershipIssue> | undefined
		>();
	});

	it("should name each file a coverage ownership rejection holds", () => {
		expectTypeOf<CoverageOwnershipError>().toExtend<Error>();
		expectTypeOf<CoverageOwnershipError["issues"]>().toEqualTypeOf<
			ReadonlyArray<OwnershipIssue>
		>();
	});

	it("should name each authored item a generated file cannot count", () => {
		expectTypeOf<AuthoredCoverageError>().toExtend<Error>();
		expectTypeOf<AuthoredCoverageError["issues"]>().toEqualTypeOf<
			ReadonlyArray<AuthoredCoverageIssue>
		>();
		expectTypeOf<AuthoredCoverageIssue>().toEqualTypeOf<{
			column: number;
			construct: string;
			line: number;
			path: string;
			reason: string;
		}>();
	});

	it("should expose defineProject for per-project config files", () => {
		expectTypeOf(defineProject).toBeFunction();
	});

	it("should type a merged config as a config input", () => {
		const base = { test: {} } satisfies ConfigInput;

		expectTypeOf(
			defineConfig(mergeConfig(base, { test: { projects: ["packages/shared"] } })),
		).toEqualTypeOf<ConfigInput>();
	});

	it("should keep the config key table private", () => {
		expectTypeOf(source).not.toHaveProperty("KEY_LOCATIONS");
	});
});
