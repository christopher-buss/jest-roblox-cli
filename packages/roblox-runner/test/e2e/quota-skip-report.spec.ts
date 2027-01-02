import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { createTemporaryDirectory } from "@isentinel/dev-vitest-utils/integration";

import path from "node:path";
import process from "node:process";
import { describe, it, vi } from "vitest";
import { createVitest } from "vitest/node";

import { QuotaSkipReporter } from "#test/helpers/unit/quota-skip-reporter.ts";

const PACKAGE_ROOT = path.join(import.meta.dirname, "../..");
const REPORT_DIRECTORY = "/reports";
const SPEC = "refused.spec.ts";

function sourceUrl(file: string): string {
	return JSON.stringify(path.join(PACKAGE_ROOT, file).replaceAll("\\", "/"));
}

function refusedSpec(assertion: string): string {
	return `
import { TaskQuotaError } from ${sourceUrl("src/submit/task-quota-error.ts")};
import { skipOnQuotaAsync } from ${sourceUrl("test/helpers/unit/quota-skip.ts")};

test("live", async (context) => {
	const refused = new TaskQuotaError({
		evidence: { kind: "create-quota", unlockTime: "2026-10-04T13:20:10.627Z" },
		message: "RESOURCE_EXHAUSTED",
	});
	const run = skipOnQuotaAsync(context, Promise.reject(refused));
	${assertion}
});
`;
}

async function runRefusedAsync(assertion: string) {
	const { fileSystem, volume } = createMemoryFileSystem();
	await using stack = new AsyncDisposableStack();
	const instance = stack.adopt(
		await createVitest({
			config: false,
			globals: true,
			reporters: [new QuotaSkipReporter(fileSystem)],
			root: createTemporaryDirectory("quota-skip-", { [SPEC]: refusedSpec(assertion) }),
			watch: false,
		}),
		async (created) => created.close(),
	);
	const { testModules } = await instance.start();
	return {
		reports: Object.values(volume.toJSON(REPORT_DIRECTORY)),
		states: testModules.flatMap((module) => {
			return module.children
				.allTests()
				.map((test) => test.result().state)
				.toArray();
		}),
	};
}

describe("quota skip report", () => {
	it.for([
		{ name: "leaves the test", assertion: "await run;" },
		{
			name: "is caught by an assertion",
			assertion: 'await expect(run).rejects.toThrow("contract-failure");',
		},
	])("should report a refusal when the skip $name", async ({ assertion }, context) => {
		context.expect.assertions(2);

		const { expect, onTestFinished } = context;
		const previous = process.exitCode;
		onTestFinished(() => {
			process.exitCode = previous;
		});
		vi.stubEnv("OPEN_CLOUD_QUOTA_REPORT_DIR", REPORT_DIRECTORY);
		vi.stubEnv("NX_TASK_TARGET_PROJECT", "roblox-runner");
		vi.stubEnv("NX_TASK_TARGET_TARGET", "e2e-live");

		const { reports, states } = await runRefusedAsync(assertion);

		expect(states).toStrictEqual(["skipped"]);
		expect(reports).toStrictEqual(["roblox-runner:e2e-live\n"]);
	});
});
