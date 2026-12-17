import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromPartial } from "@total-typescript/shoehorn";

import process from "node:process";
import { describe, it, type TestContext, vi } from "vitest";
import type { TestModule } from "vitest/node";

import { NOTE_PREFIX, QuotaSkipReporter } from "./quota-skip-reporter.ts";

const REPORT_DIRECTORY = "/reports";

interface FakeResult {
	note?: string | undefined;
	state: "passed" | "skipped";
}

function makeModules(results: Array<FakeResult>): ReadonlyArray<TestModule> {
	const tests = results.map((result) => ({ result: () => result }));
	return [fromPartial<TestModule>({ children: { allTests: () => tests.values() } })];
}

function quotaSkip(reason = "Roblox refused the task create"): FakeResult {
	return { note: `${NOTE_PREFIX} ${reason}`, state: "skipped" };
}

function setupReporter(onTestFinished: TestContext["onTestFinished"]) {
	const previous = process.exitCode;
	onTestFinished(() => {
		process.exitCode = previous;
	});
	const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
	const { fileSystem, volume } = createMemoryFileSystem();

	return {
		printed: () => write.mock.calls.map(([chunk]) => String(chunk)).join(""),
		reportContents: () => Object.values(volume.toJSON(REPORT_DIRECTORY)),
		reporter: new QuotaSkipReporter(fileSystem),
	};
}

describe(QuotaSkipReporter, () => {
	it("should leave a run without quota skips alone", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { reporter } = setupReporter(onTestFinished);
		process.exitCode = 0;

		reporter.onTestRunEnd(
			makeModules([
				{ state: "passed" },
				{ note: undefined, state: "skipped" },
				{ note: "other", state: "skipped" },
			]),
			[],
			"passed",
		);

		expect(process.exitCode).toBe(0);
	});

	it("should fail an otherwise green run and report its Nx task", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const { reportContents, reporter } = setupReporter(onTestFinished);
		vi.stubEnv("OPEN_CLOUD_QUOTA_REPORT_DIR", REPORT_DIRECTORY);
		vi.stubEnv("NX_TASK_TARGET_PROJECT", "jest-roblox-cli");
		vi.stubEnv("NX_TASK_TARGET_TARGET", "e2e-live");

		reporter.onTestRunEnd(makeModules([{ state: "passed" }, quotaSkip()]), [], "passed");

		expect(process.exitCode).toBe(1);
		expect(reportContents()).toStrictEqual(["jest-roblox-cli:e2e-live\n"]);
	});

	it("should print each refusal reason once with its test count", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { printed, reporter } = setupReporter(onTestFinished);
		const fresh = "Roblox refused the task create until 2026-12-17T10:00:00.000Z";
		const remembered =
			"a refusal recorded earlier on this machine holds until 2026-12-17T10:00:00.000Z";

		reporter.onTestRunEnd(
			makeModules([quotaSkip(remembered), quotaSkip(fresh), quotaSkip(remembered)]),
			[],
			"passed",
		);

		expect(printed()).toBe(
			[
				"",
				"3 live test(s) skipped on the Open Cloud task create quota. Failing the run so the skip is not cached.",
				`  2 test(s): ${remembered}`,
				`  1 test(s): ${fresh}`,
				"",
			].join("\n"),
		);
	});

	it("should report nothing outside an Nx task", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		const { reportContents, reporter } = setupReporter(onTestFinished);
		vi.stubEnv("OPEN_CLOUD_QUOTA_REPORT_DIR", REPORT_DIRECTORY);
		vi.stubEnv("NX_TASK_TARGET_PROJECT", undefined);

		reporter.onTestRunEnd(makeModules([quotaSkip()]), [], "passed");

		expect(process.exitCode).toBe(1);
		expect(reportContents()).toBeEmpty();
	});

	it("should report nothing for a task without a target", ({ expect, onTestFinished }) => {
		expect.assertions(2);

		const { reportContents, reporter } = setupReporter(onTestFinished);
		vi.stubEnv("OPEN_CLOUD_QUOTA_REPORT_DIR", REPORT_DIRECTORY);
		vi.stubEnv("NX_TASK_TARGET_PROJECT", "jest-roblox-cli");
		vi.stubEnv("NX_TASK_TARGET_TARGET", undefined);

		reporter.onTestRunEnd(makeModules([quotaSkip()]), [], "passed");

		expect(process.exitCode).toBe(1);
		expect(reportContents()).toBeEmpty();
	});

	it("should write no report when the run also failed for another reason", ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const { reportContents, reporter } = setupReporter(onTestFinished);
		vi.stubEnv("OPEN_CLOUD_QUOTA_REPORT_DIR", REPORT_DIRECTORY);
		vi.stubEnv("NX_TASK_TARGET_PROJECT", "jest-roblox-cli");

		reporter.onTestRunEnd(makeModules([quotaSkip()]), [], "failed");

		expect(reportContents()).toBeEmpty();
	});

	it("should fail the run without a report directory", ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const { reporter } = setupReporter(onTestFinished);
		vi.stubEnv("OPEN_CLOUD_QUOTA_REPORT_DIR", undefined);

		reporter.onTestRunEnd(makeModules([quotaSkip()]), [], "passed");

		expect(process.exitCode).toBe(1);
	});
});
