import { fromAny, fromPartial } from "@total-typescript/shoehorn";

import * as path from "node:path";
import { describe, it, vi } from "vitest";

import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import { createRunSeams } from "#test/helpers/unit/run-seams.ts";
import { makeExecuteResult } from "#test/helpers/unit/spec-results.ts";
import type { CliOptions, ResolvedConfig } from "../../config/resolved/resolved-config.ts";
import type { CoverageManifest } from "../../coverage-data/manifest/manifest.ts";
import type { MappedCoverageResult } from "../../coverage-report/mapper/mapper.ts";
import type { ExecuteResult } from "../../executor/executor-types.ts";
import type { PartialRun } from "../../related/partial-run.ts";
import type { ProjectResult } from "../../results/run-result-types.ts";
import type { RunSeams } from "../seams.ts";
import { buildMultiRunResult, type MultiRunResultInput } from "./multi-result.ts";

function input({
	cli = {},
	cliFiles,
	config = {},
	partialRun,
	projectNames,
	projectResults = [],
}: {
	cli?: Partial<CliOptions>;
	cliFiles?: Array<string> | undefined;
	config?: Partial<ResolvedConfig>;
	partialRun?: PartialRun | undefined;
	projectNames?: Array<string> | undefined;
	projectResults?: Array<ProjectResult> | undefined;
}): MultiRunResultInput {
	return fromAny<MultiRunResultInput, unknown>({
		cli: { files: cliFiles, project: projectNames, ...cli },
		discovery: {
			fileBase: "/repo",
			partialRun,
			projects: [],
			rootConfig: { ...createResolvedConfig(), rootDir: "/repo", ...config },
		},
		outcome: {
			placeBuildMs: 5,
			projectResults,
			typecheck: { result: undefined },
		},
		plan: { matchedRuntimeFiles: ["/repo/src/matched.spec.ts"] },
		seams: createRunSeams(),
		staged: { coverageArtifacts: undefined, coverageMs: 17, stagingMs: 7 },
	});
}

const MANIFEST = fromPartial<CoverageManifest>({ files: {} });

const UNIVERSE = fromAny<MappedCoverageResult, unknown>({ files: {} });

function coverageConfig(overrides: Partial<ResolvedConfig> = {}): ResolvedConfig {
	return {
		...createResolvedConfig(),
		collectCoverage: true,
		coverageDirectory: "cov",
		rootDir: "/repo",
		...overrides,
	};
}

function coverageOf({
	config,
	hits,
	manifest,
	seams = createRunSeams(),
}: {
	config: ResolvedConfig;
	hits: ExecuteResult["coverageData"];
	manifest?: CoverageManifest;
	seams?: RunSeams;
}): ReturnType<typeof buildMultiRunResult>["coverage"] {
	const run = input({
		projectResults: [{ displayName: "a", result: makeExecuteResult({ coverageData: hits }) }],
	});
	return buildMultiRunResult({
		...run,
		discovery: { ...run.discovery, rootConfig: config },
		seams,
		staged: { ...run.staged, coverageManifest: manifest },
	}).coverage;
}

describe("multi-result", () => {
	describe(buildMultiRunResult, () => {
		it("should preserve an empty full-run result without adding optional merged fields", ({
			expect,
		}) => {
			expect.assertions(1);

			expect(buildMultiRunResult(input({}))).toStrictEqual({
				affected: undefined,
				coverage: undefined,
				coverageArtifacts: undefined,
				coverageChangedFiles: undefined,
				coverageDisplayFilter: undefined,
				coverageMs: 17,
				filteredRun: false,
				output: expect.objectContaining({
					perUnitGameOutput: false,
					perUnitOutputFile: false,
				}),
				projectResults: [],
				stagingMs: 12,
				typecheckResult: undefined,
			});
		});

		it.for<{ cli?: Partial<CliOptions>; config?: Partial<ResolvedConfig>; label: string }>([
			{ cli: { files: ["src/a.spec.ts"] }, label: "positional files" },
			{ cli: { project: ["client"] }, label: "--project" },
			{ config: { testPathPattern: "math" }, label: "testPathPattern" },
			{ config: { testNamePattern: "adds" }, label: "testNamePattern" },
		])("should flag a run filtered by $label", (filter, { expect }) => {
			expect.assertions(1);

			expect(buildMultiRunResult(input(filter)).filteredRun).toBeTrue();
		});

		it.for<PartialRun>([
			{ files: ["/repo/src/a.luau"], kind: "changed", since: "HEAD" },
			{ files: ["/repo/src/a.luau"], kind: "related" },
		])(
			"should narrow coverage to the files of a $kind Partial Run",
			(partialRun, { expect }) => {
				expect.assertions(2);

				const run = input({ partialRun });
				const result = buildMultiRunResult({
					...run,
					discovery: { ...run.discovery, rootConfig: coverageConfig() },
					outcome: {
						...run.outcome,
						projectResults: [
							{ displayName: "a", result: makeExecuteResult({ coverageData: {} }) },
						],
					},
					seams: createRunSeams({
						mapCoverage: () => {
							return fromAny({
								files: {
									"/repo/src/a.luau": { s: { 0: 0 } },
									"/repo/src/untested.luau": { s: { 0: 0 } },
								},
							});
						},
					}),
					staged: { ...run.staged, coverageManifest: MANIFEST },
				});

				expect(result.coverageChangedFiles).toBe(partialRun.files);
				expect(Object.keys(result.coverage!.units[0]!.universe.files)).toStrictEqual([
					"/repo/src/a.luau",
				]);
			},
		);

		it("should not narrow display coverage for empty positional or project filters", ({
			expect,
		}) => {
			expect.assertions(2);

			expect(
				buildMultiRunResult(input({ cliFiles: [] })).coverageDisplayFilter,
			).toBeUndefined();
			expect(
				buildMultiRunResult(input({ projectNames: [] })).coverageDisplayFilter,
			).toBeUndefined();
		});

		it("should create a source-twin display filter for positional files", ({ expect }) => {
			expect.assertions(2);

			const { coverageDisplayFilter } = buildMultiRunResult(
				input({ cliFiles: ["src/direct.spec.ts"] }),
			);

			expect(coverageDisplayFilter!("/repo/src/direct.ts")).toBeTrue();
			expect(coverageDisplayFilter!("/repo/src/other.ts")).toBeFalse();
		});

		it("should resolve positional files against the selection base, not rootDir", ({
			expect,
		}) => {
			expect.assertions(1);

			const run = input({ cliFiles: ["direct.spec.ts"] });
			const { coverageDisplayFilter } = buildMultiRunResult({
				...run,
				discovery: { ...run.discovery, fileBase: "/repo/src" },
			});

			expect(coverageDisplayFilter!("/repo/src/direct.ts")).toBeTrue();
		});

		it("should show the files under a positional directory", ({ expect }) => {
			expect.assertions(3);

			const { coverageDisplayFilter } = buildMultiRunResult(
				input({ cliFiles: ["src/client"] }),
			);

			expect(coverageDisplayFilter!("/repo/src/client/a.ts")).toBeTrue();
			expect(coverageDisplayFilter!("/repo/src/client/deep/b.ts")).toBeTrue();
			expect(coverageDisplayFilter!("/repo/src/clientele.ts")).toBeFalse();
		});

		it("should not narrow by project roots for an empty project list", ({ expect }) => {
			expect.assertions(1);

			const run = input({ projectNames: [] });
			const { coverageDisplayFilter } = buildMultiRunResult({
				...run,
				discovery: {
					...run.discovery,
					projects: [fromPartial({ include: ["src/client/**/*.spec.ts"] })],
				},
			});

			expect(coverageDisplayFilter).toBeUndefined();
		});
	});

	describe("buildMultiRunResult coverage", () => {
		it("should map nothing when coverage is off", ({ expect }) => {
			expect.assertions(1);

			expect(
				coverageOf({
					config: coverageConfig({ collectCoverage: false }),
					hits: fromAny({}),
				}),
			).toBeUndefined();
		});

		it("should carry a notice when no coverage data came back", ({ expect }) => {
			expect.assertions(1);

			expect(coverageOf({ config: coverageConfig(), hits: undefined })).toStrictEqual({
				notice: "Warning: coverage data was empty. The Rojo project may point at uninstrumented source",
				units: [],
			});
		});

		it("should carry a notice when the manifest is missing", ({ expect }) => {
			expect.assertions(1);

			expect(
				coverageOf({
					config: coverageConfig(),
					hits: fromAny({}),
				}),
			).toStrictEqual({
				notice: "Warning: Coverage manifest not found, skipping TS mapping",
				units: [],
			});
		});

		it("should map the hits through the staged manifest into one unit", ({ expect }) => {
			expect.assertions(1);

			const mapCoverage = vi.fn<() => MappedCoverageResult>(() => UNIVERSE);
			const config = coverageConfig({
				collectCoverageFrom: ["src/**/*.ts"],
				coverageThreshold: { lines: 80 },
			});

			expect(
				coverageOf({
					config,
					hits: fromAny({ "x.luau": {} }),
					manifest: MANIFEST,
					seams: createRunSeams({ mapCoverage }),
				}),
			).toStrictEqual({
				units: [
					{
						coverageDirectory: path.resolve("/repo", "cov"),
						coverageThreshold: { lines: 80 },
						label: undefined,
						reporters: config.coverageReporters,
						universe: { files: {} },
					},
				],
			});
		});

		it("should map the merged hits of every project under the source globs", ({ expect }) => {
			expect.assertions(2);

			function mapCoverage({
				coverageData,
			}: Parameters<RunSeams["mapCoverage"]>[0]): MappedCoverageResult {
				return fromAny({ files: coverageData });
			}

			const run = input({
				projectResults: [
					{
						displayName: "a",
						result: makeExecuteResult({
							coverageData: fromAny({ "a.luau": { s: { "0": 1 } } }),
						}),
					},
					{
						displayName: "b",
						result: makeExecuteResult({
							coverageData: fromAny({ "b.luau": { s: { "0": 1 } } }),
						}),
					},
				],
			});
			const result = buildMultiRunResult({
				...run,
				discovery: {
					...run.discovery,
					rootConfig: coverageConfig(),
				},
				seams: createRunSeams({ mapCoverage }),
				staged: { ...run.staged, coverageManifest: MANIFEST },
			});

			expect(result.coverage!.units).toHaveLength(1);
			expect(result.coverage!.units[0]!.universe.files).toStrictEqual(
				fromAny<MappedCoverageResult["files"], unknown>({
					"a.luau": { s: { "0": 1 } },
					"b.luau": { s: { "0": 1 } },
				}),
			);
		});
	});
});
