import { fromAny } from "@total-typescript/shoehorn";

import process from "node:process";
import { describe, it, type TestContext, vi } from "vitest";

import type { MappedCoverageResult } from "../coverage-report/mapper/mapper.ts";
import type { CoverageReportUnit, OutputSettings } from "../results/run-result-types.ts";
import { type CoveragePipeline, printFinalStatus, processCoverage } from "./coverage-output.ts";

const UNIVERSE = fromAny<MappedCoverageResult, unknown>({ files: {} });

type ThresholdFailure = ReturnType<CoveragePipeline["checkThresholds"]>["failures"][number];

function makeSettings(
	overrides: Partial<OutputSettings> = {},
): Pick<OutputSettings, "formatters" | "silent" | "verbose"> {
	return { formatters: ["default"], silent: false, verbose: false, ...overrides };
}

function makePipeline(overrides: Partial<CoveragePipeline> = {}) {
	return {
		checkThresholds: vi.fn<CoveragePipeline["checkThresholds"]>(() => {
			return { failures: [], passed: true };
		}),
		countHiddenIncompleteFiles: vi.fn<CoveragePipeline["countHiddenIncompleteFiles"]>(() => 0),
		generateReports: vi.fn<CoveragePipeline["generateReports"]>(),
		...overrides,
	};
}

function captureOutput(onTestFinished: TestContext["onTestFinished"]) {
	const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
	onTestFinished(() => {
		stdout.mockRestore();
		stderr.mockRestore();
	});
	return {
		stderr: () => stderr.mock.calls.map(([chunk]) => String(chunk)).join(""),
		stdout: () => stdout.mock.calls.map(([chunk]) => String(chunk)).join(""),
	};
}

function makeUnit(overrides: Partial<CoverageReportUnit> = {}): CoverageReportUnit {
	return {
		coverageDirectory: "/repo/coverage",
		reporters: ["text"],
		universe: UNIVERSE,
		...overrides,
	};
}

function failingPipeline(failure: ThresholdFailure, hiddenFiles = 0) {
	return makePipeline({
		checkThresholds: vi.fn<CoveragePipeline["checkThresholds"]>(() => {
			return { failures: [failure], passed: false };
		}),
		countHiddenIncompleteFiles: vi.fn<CoveragePipeline["countHiddenIncompleteFiles"]>(
			() => hiddenFiles,
		),
	});
}

describe("coverage-output", () => {
	describe(processCoverage, () => {
		it("should skip everything when the run collected no coverage", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const output = captureOutput(onTestFinished);

			expect(
				processCoverage({
					coverage: undefined,
					pipeline: makePipeline(),
					settings: makeSettings(),
				}),
			).toBeTrue();
			expect(output.stdout()).toBe("");
		});

		it("should write the notice and pass when nothing was mappable", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			const output = captureOutput(onTestFinished);
			const pipeline = makePipeline();

			expect(
				processCoverage({
					coverage: { notice: "Warning: nothing", units: [] },
					pipeline,
					settings: makeSettings(),
				}),
			).toBeTrue();
			expect(output.stderr()).toBe("Warning: nothing\n");
			expect(pipeline.generateReports).not.toHaveBeenCalled();
		});

		it("should keep the notice off stderr when silent", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const output = captureOutput(onTestFinished);

			processCoverage({
				coverage: { notice: "Warning: nothing", units: [] },
				pipeline: makePipeline(),
				settings: makeSettings({ silent: true }),
			});

			expect(output.stderr()).toBe("");
		});

		it("should report an unlabelled unit and pass without a threshold", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(5);

			const output = captureOutput(onTestFinished);
			const pipeline = makePipeline();

			expect(
				processCoverage({
					coverage: { units: [makeUnit()] },
					pipeline,
					settings: makeSettings(),
				}),
			).toBeTrue();
			expect(output.stdout()).toContain("Coverage report from");
			expect(output.stdout()).not.toContain("undefined");
			expect(pipeline.generateReports).toHaveBeenCalledWith(
				expect.objectContaining({
					agentMode: false,
					coverageDirectory: "/repo/coverage",
					mapped: UNIVERSE,
				}),
			);
			expect(pipeline.checkThresholds).not.toHaveBeenCalled();
		});

		it("should fail and name each unmet metric of an unlabelled unit", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			const output = captureOutput(onTestFinished);

			expect(
				processCoverage({
					coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
					pipeline: failingPipeline({ actual: 50, metric: "lines", threshold: 80 }),
					settings: makeSettings(),
				}),
			).toBeFalse();
			expect(output.stderr()).toBe("Coverage threshold not met for lines: 50.00% < 80%\n");
		});

		it("should name --no-coverage when a filtered run fails the threshold", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const output = captureOutput(onTestFinished);

			processCoverage({
				coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
				isFilteredRun: true,
				pipeline: failingPipeline({ actual: 50, metric: "lines", threshold: 80 }),
				settings: makeSettings(),
			});

			expect(output.stderr()).toBe(
				"Coverage threshold not met for lines: 50.00% < 80%\n" +
					"Coverage thresholds apply to every file in the coverage report, but this run was filtered; pass --no-coverage on a filtered run.\n",
			);
		});

		it("should tell an agent not to rerun when only coverage failed a filtered run", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const output = captureOutput(onTestFinished);

			processCoverage({
				areTestsPassed: true,
				coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
				isFilteredRun: true,
				pipeline: failingPipeline({ actual: 50, metric: "lines", threshold: 80 }),
				settings: makeSettings({ formatters: ["agent"] }),
			});

			expect(output.stderr()).toBe(
				"Coverage threshold not met for lines: 50.00% < 80%\n" +
					"The tests passed; only the coverage thresholds failed, because thresholds judge every file and this run was filtered. Do not rerun; add --no-coverage to the next filtered run.\n",
			);
		});

		it("should count the incomplete files a narrowed agent table hides", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const output = captureOutput(onTestFinished);

			processCoverage({
				agentTextFilter: () => true,
				areTestsPassed: true,
				coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
				isFilteredRun: true,
				pipeline: failingPipeline({ actual: 50, metric: "lines", threshold: 80 }, 3),
				settings: makeSettings({ formatters: ["agent"] }),
			});

			expect(output.stderr()).toBe(
				"Coverage threshold not met for lines: 50.00% < 80%\n" +
					"Not shown: 3 files below 100% outside this filter.\n" +
					"The tests passed; only the coverage thresholds failed, because thresholds judge every file and this run was filtered. Do not rerun; add --no-coverage to the next filtered run.\n",
			);
		});

		it("should print no count when the narrowed table hides no incomplete file", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const output = captureOutput(onTestFinished);

			processCoverage({
				agentTextFilter: () => true,
				coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
				isFilteredRun: true,
				pipeline: failingPipeline({ actual: 50, metric: "lines", threshold: 80 }),
				settings: makeSettings({ formatters: ["agent"] }),
			});

			expect(output.stderr()).not.toContain("outside this filter");
		});

		it.for<Array<"html" | "text-summary">>([["text-summary"], ["html"]])(
			"should print no count when the reporters %j print no text table",
			(reporters, { expect, onTestFinished }) => {
				expect.assertions(1);

				const output = captureOutput(onTestFinished);

				processCoverage({
					agentTextFilter: () => true,
					coverage: {
						units: [makeUnit({ coverageThreshold: { lines: 80 }, reporters })],
					},
					isFilteredRun: true,
					pipeline: failingPipeline({ actual: 50, metric: "lines", threshold: 80 }, 3),
					settings: makeSettings({ formatters: ["agent"] }),
				});

				expect(output.stderr()).not.toContain("outside this filter");
			},
		);

		it("should pass the reporter no table filter outside agent mode", ({ expect }) => {
			expect.assertions(1);

			const pipeline = makePipeline();

			processCoverage({
				agentTextFilter: () => true,
				coverage: { units: [makeUnit()] },
				pipeline,
				settings: makeSettings({ silent: true }),
			});

			expect(pipeline.generateReports).toHaveBeenCalledWith(
				expect.objectContaining({ agentTextFilter: undefined }),
			);
		});

		it("should print no count outside agent mode", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const output = captureOutput(onTestFinished);

			processCoverage({
				agentTextFilter: () => true,
				coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
				isFilteredRun: true,
				pipeline: failingPipeline({ actual: 50, metric: "lines", threshold: 80 }, 3),
				settings: makeSettings(),
			});

			expect(output.stderr()).not.toContain("outside this filter");
		});

		it.for<{ areTestsPassed: boolean | undefined; label: string }>([
			{ areTestsPassed: false, label: "the tests also failed" },
			{ areTestsPassed: undefined, label: "the test result is unknown" },
		])(
			"should give an agent the general hint when $label",
			({ areTestsPassed }, { expect, onTestFinished }) => {
				expect.assertions(1);

				const output = captureOutput(onTestFinished);

				processCoverage({
					areTestsPassed,
					coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
					isFilteredRun: true,
					pipeline: failingPipeline({ actual: 50, metric: "lines", threshold: 80 }),
					settings: makeSettings({ formatters: ["agent"] }),
				});

				expect(output.stderr()).toContain("pass --no-coverage on a filtered run.\n");
			},
		);

		it("should give a filtered run that meets the threshold no hint", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			const output = captureOutput(onTestFinished);

			processCoverage({
				coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
				isFilteredRun: true,
				pipeline: makePipeline(),
				settings: makeSettings(),
			});

			expect(output.stderr()).toBe("");
		});

		it("should pass when the threshold is met", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			captureOutput(onTestFinished);

			expect(
				processCoverage({
					coverage: { units: [makeUnit({ coverageThreshold: { lines: 80 } })] },
					pipeline: makePipeline(),
					settings: makeSettings(),
				}),
			).toBeTrue();
		});

		it("should label and gate every package on its own threshold", ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(4);

			const output = captureOutput(onTestFinished);
			const pipeline = failingPipeline({ actual: 10, metric: "branches", threshold: 90 });

			expect(
				processCoverage({
					coverage: {
						units: [
							makeUnit({ coverageThreshold: { branches: 90 }, label: "alpha" }),
							makeUnit({ label: "beta" }),
						],
					},
					pipeline,
					settings: makeSettings({ formatters: ["agent"] }),
				}),
			).toBeFalse();
			expect(output.stdout()).toContain("\nalpha\n");
			expect(output.stderr()).toBe(
				"Coverage threshold not met for alpha branches: 10.00% < 90%\n",
			);
			expect(pipeline.generateReports).toHaveBeenCalledWith(
				expect.objectContaining({ agentMode: true }),
			);
		});

		it("should print neither header nor labels when silent", ({ expect, onTestFinished }) => {
			expect.assertions(1);

			const output = captureOutput(onTestFinished);

			processCoverage({
				coverage: { units: [makeUnit({ label: "alpha" })] },
				pipeline: makePipeline(),
				settings: makeSettings({ silent: true }),
			});

			expect(output.stdout()).toBe("");
		});
	});

	describe(printFinalStatus, () => {
		it.for([
			{ badge: " PASS ", passed: true },
			{ badge: " FAIL ", passed: false },
		])(
			"should write the bare badge for passed=$passed",
			({ badge, passed }, { expect, onTestFinished }) => {
				expect.assertions(2);

				const output = captureOutput(onTestFinished);
				printFinalStatus(passed);

				expect(output.stdout()).toContain(badge);
				expect(output.stdout()).not.toContain("coverage");
			},
		);

		it("should name the cause after the badge", ({ expect, onTestFinished }) => {
			expect.assertions(2);

			const output = captureOutput(onTestFinished);
			printFinalStatus(false, "coverage thresholds not met");

			expect(output.stdout()).toContain(" FAIL ");
			expect(output.stdout().endsWith(" coverage thresholds not met\n")).toBeTrue();
		});
	});
});
