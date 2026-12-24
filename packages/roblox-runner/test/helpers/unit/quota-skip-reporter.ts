import { randomUUID } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import type { Reporter, TestModule, TestRunEndReason } from "vitest/node";

import type { QuotaLockoutFileSystem } from "#src/quota-lockout.ts";

export const NOTE_PREFIX = "open-cloud-quota:";

/** The file operations the report needs; `node:fs` satisfies it. */
export type QuotaReportFileSystem = Pick<QuotaLockoutFileSystem, "mkdirSync" | "writeFileSync">;

/**
 * Fails a run whose live tests skipped on the quota, so the skip is never
 * cached, and names its Nx task in `OPEN_CLOUD_QUOTA_REPORT_DIR`.
 */
export class QuotaSkipReporter implements Reporter {
	private readonly fileSystem: QuotaReportFileSystem;

	constructor(fileSystem: QuotaReportFileSystem) {
		this.fileSystem = fileSystem;
	}

	/**
	 * Prints each refusal reason and fails the run when a test skipped on the
	 * quota.
	 *
	 * @param testModules - The finished test files.
	 * @param _unhandledErrors - Unused.
	 * @param reason - Whether the run failed for another reason.
	 */
	public onTestRunEnd(
		testModules: ReadonlyArray<TestModule>,
		_unhandledErrors: ReadonlyArray<unknown>,
		reason: TestRunEndReason,
	): void {
		const reasons = countQuotaSkipReasons(testModules);
		if (reasons.size === 0) {
			return;
		}

		const skippedTests = reasons.values().reduce((sum, count) => sum + count, 0);
		const lines = [
			"",
			`${skippedTests} live test(s) skipped on the Open Cloud task create quota. Failing the run so the skip is not cached.`,
			...Array.from(reasons, ([detail, count]) => `  ${count} test(s): ${detail}`),
			"",
		];
		process.stderr.write(lines.join("\n"));
		if (reason === "passed") {
			this.writeReport();
		}

		process.exitCode = 1;
	}

	private writeReport(): void {
		const directory = process.env["OPEN_CLOUD_QUOTA_REPORT_DIR"];
		const project = process.env["NX_TASK_TARGET_PROJECT"];
		const target = process.env["NX_TASK_TARGET_TARGET"];
		if (directory === undefined || project === undefined || target === undefined) {
			return;
		}

		this.fileSystem.mkdirSync(directory, { recursive: true });
		this.fileSystem.writeFileSync(path.join(directory, randomUUID()), `${project}:${target}\n`);
	}
}

function countQuotaSkipReasons(testModules: ReadonlyArray<TestModule>): Map<string, number> {
	const reasons = new Map<string, number>();
	for (const module of testModules) {
		for (const test of module.children.allTests()) {
			const result = test.result();
			if (result.state !== "skipped" || result.note?.startsWith(NOTE_PREFIX) !== true) {
				continue;
			}

			const detail = result.note.slice(NOTE_PREFIX.length).trim();
			reasons.set(detail, (reasons.get(detail) ?? 0) + 1);
		}
	}

	return reasons;
}
