import { fromAny, fromPartial } from "@total-typescript/shoehorn";

import { describe, it, vi } from "vitest";

import type { CoverageManifest } from "../coverage-data/manifest/manifest.ts";
import type { CoverageMapper } from "../coverage-report/mapper/mapper.ts";
import { toCoverageUnit } from "./coverage-unit.ts";

type CoverageUnitSettings = Parameters<typeof toCoverageUnit>[0]["settings"];

const MANIFEST = fromPartial<CoverageManifest>({ files: {} });

const SETTINGS = {
	coverageDirectory: "/pkg/coverage",
	coverageReporters: ["text"],
	rootDir: "/pkg",
} satisfies CoverageUnitSettings;

function mapperOver(paths: Array<string>) {
	return vi.fn<CoverageMapper>(() => {
		return fromPartial({ files: Object.fromEntries(paths.map((key) => [key, { path: key }])) });
	});
}

describe("coverage-unit", () => {
	describe(toCoverageUnit, () => {
		it("should give a notice and no unit when no coverage data came back", ({ expect }) => {
			expect.assertions(1);

			expect(
				toCoverageUnit({
					coverageData: undefined,
					manifest: MANIFEST,
					mapCoverage: mapperOver([]),
					settings: SETTINGS,
				}),
			).toStrictEqual({
				notice: "Warning: coverage data was empty. The Rojo project may point at uninstrumented source",
				units: [],
			});
		});

		it("should name the unit's label in a missing-manifest notice", ({ expect }) => {
			expect.assertions(1);

			expect(
				toCoverageUnit({
					coverageData: fromAny({}),
					label: "@scope/pkg",
					manifest: undefined,
					mapCoverage: mapperOver([]),
					settings: SETTINGS,
				}),
			).toStrictEqual({
				notice: "Warning: Coverage manifest not found, skipping TS mapping (@scope/pkg)",
				units: [],
			});
		});

		it("should match include globs against rootDir, not the working directory", ({
			expect,
		}) => {
			expect.assertions(1);

			const coverage = toCoverageUnit({
				coverageData: fromAny({}),
				manifest: MANIFEST,
				mapCoverage: mapperOver(["/pkg/src/a.ts", "/pkg/src/a.spec.ts", "/other/src/b.ts"]),
				settings: {
					...SETTINGS,
					collectCoverageFrom: ["src/**/*.ts", "!**/*.spec.ts"],
				},
			});

			expect(Object.keys(coverage.units[0]!.universe.files)).toStrictEqual(["/pkg/src/a.ts"]);
		});

		it.for([
			{ collectCoverageFrom: undefined, expected: ["src/loaded.luau"] },
			{ collectCoverageFrom: [], expected: ["src/loaded.luau"] },
			{ collectCoverageFrom: ["src/**"], expected: ["src/loaded.luau", "src/unloaded.luau"] },
		])(
			"should map the right files when collectCoverageFrom is $collectCoverageFrom",
			({ collectCoverageFrom, expected }, { expect }) => {
				expect.assertions(1);

				const mapCoverage = mapperOver([]);
				toCoverageUnit({
					coverageData: { "src/loaded.luau": { s: { 1: 1 } } },
					manifest: fromPartial<CoverageManifest>({
						files: {
							"src/loaded.luau": fromAny({ key: "loaded" }),
							"src/unloaded.luau": fromAny({ key: "unloaded" }),
						},
					}),
					mapCoverage,
					settings: { ...SETTINGS, collectCoverageFrom },
				});

				expect(Object.keys(mapCoverage.mock.calls[0]![0].manifest.files)).toStrictEqual(
					expected,
				);
			},
		);

		it("should give the same report for an unset and an empty collectCoverageFrom", ({
			expect,
		}) => {
			expect.assertions(2);

			function reportWith(collectCoverageFrom: Array<string> | undefined) {
				return toCoverageUnit({
					coverageData: fromAny({}),
					manifest: MANIFEST,
					mapCoverage: mapperOver(["/pkg/src/a.luau", "/pkg/src/start.client.luau"]),
					settings: { ...SETTINGS, collectCoverageFrom },
				});
			}

			const unset = reportWith(undefined);

			expect(reportWith([])).toStrictEqual(unset);
			expect(Object.keys(unset.units[0]!.universe.files)).toStrictEqual(["/pkg/src/a.luau"]);
		});

		it("should drop files matching an ignore pattern", ({ expect }) => {
			expect.assertions(1);

			const coverage = toCoverageUnit({
				coverageData: fromAny({}),
				manifest: MANIFEST,
				mapCoverage: mapperOver(["/pkg/src/a.ts", "/pkg/gen/b.ts"]),
				settings: { ...SETTINGS, coveragePathIgnorePatterns: ["gen/**"] },
			});

			expect(Object.keys(coverage.units[0]!.universe.files)).toStrictEqual(["/pkg/src/a.ts"]);
		});

		it("should carry the unit's report and gate settings", ({ expect }) => {
			expect.assertions(1);

			const coverage = toCoverageUnit({
				coverageData: fromAny({}),
				label: "pkg",
				manifest: MANIFEST,
				mapCoverage: mapperOver([]),
				settings: { ...SETTINGS, coverageThreshold: { lines: 80 } },
			});

			expect(coverage).toStrictEqual({
				units: [
					{
						coverageDirectory: "/pkg/coverage",
						coverageThreshold: { lines: 80 },
						label: "pkg",
						reporters: ["text"],
						universe: { files: {} },
					},
				],
			});
		});
	});

	describe("partial runs", () => {
		it("should scope reports and thresholds to changed files within the configured universe", ({
			expect,
		}) => {
			expect.assertions(1);

			const result = toCoverageUnit({
				changedFiles: ["/pkg/src/a.ts", "/pkg/src/a.spec.ts", "/pkg/deleted.ts"],
				coverageData: fromAny({}),
				manifest: MANIFEST,
				mapCoverage: mapperOver(["/pkg/src/a.ts", "/pkg/src/b.ts", "/pkg/src/a.spec.ts"]),
				settings: { ...SETTINGS, collectCoverageFrom: ["src/**/*.ts", "!**/*.spec.ts"] },
			});

			expect(Object.keys(result.units[0]!.universe.files)).toStrictEqual(["/pkg/src/a.ts"]);
		});
	});
});
