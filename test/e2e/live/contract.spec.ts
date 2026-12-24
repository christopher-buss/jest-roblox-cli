import { OcaleRunner, TaskStallError } from "@isentinel/roblox-runner";
import { skipOnQuotaAsync, skipWhileQuotaLocked } from "@isentinel/roblox-runner/testing/unit";

import type { TestContext } from "vitest";
import { describe, it } from "vitest";

import {
	type FakeOpenCloudTask,
	startFakeOpenCloudServerAsync,
} from "#test/helpers/e2e/fake-open-cloud/fake-open-cloud.ts";
import { MAXIMUM_SUBMIT_MS } from "#test/helpers/e2e/live-budgets.ts";
import { liveCredentials, liveQuotaLockout } from "#test/helpers/e2e/live-gate.ts";

const TASK_TIMEOUT_MS = 10_000;
const TASK_TEST_TIMEOUT_MS = MAXIMUM_SUBMIT_MS + 120_000;

interface ContractCase {
	createRunnerAsync: (tasks: Array<FakeOpenCloudTask>) => Promise<OcaleRunner>;
	skipWhileLocked: (context: TestContext) => void;
}

const liveCase = resolveLiveCase();
const fake = {
	createRunnerAsync: async (tasks) => {
		const server = await startFakeOpenCloudServerAsync(tasks);
		return new OcaleRunner(
			{ apiKey: "test-api-key", placeId: "456", universeId: "123" },
			{ baseUrl: server.baseUrl },
		);
	},
	skipWhileLocked: () => {},
} satisfies ContractCase;
const fakeEntry = { name: "fake", settleTaskAsync: awaitTaskAsync, testCase: fake };
const cases =
	liveCase === undefined
		? [fakeEntry]
		: [fakeEntry, { name: "live", settleTaskAsync: skipOnQuotaAsync, testCase: liveCase }];

describe.for(cases)("open Cloud contract ($name)", ({ settleTaskAsync, testCase }) => {
	it(
		"should reject with the task's failure when the script errors",
		async (context) => {
			context.expect.assertions(1);
			const { expect } = context;
			testCase.skipWhileLocked(context);

			const runner = await testCase.createRunnerAsync([
				{ errorMessage: "contract-failure", jestOutput: "", state: "FAILED" },
			]);
			const run = settleTaskAsync(
				context,
				executeOnceRecoveredAsync(runner, 'error("contract-failure")'),
			);

			await expect(run).rejects.toThrow(/Roblox task failed[\s\S]*contract-failure/);
		},
		TASK_TEST_TIMEOUT_MS,
	);
});

function resolveLiveCase(): ContractCase | undefined {
	const credentials = liveCredentials();
	if (credentials === undefined) {
		return undefined;
	}

	return {
		createRunnerAsync: async () => {
			return new OcaleRunner(credentials, { quotaLockout: liveQuotaLockout() });
		},
		skipWhileLocked: (context) => {
			skipWhileQuotaLocked(context, {
				apiKey: credentials.apiKey,
				store: liveQuotaLockout(),
			});
		},
	};
}

async function executeOnceRecoveredAsync(runner: OcaleRunner, script: string) {
	try {
		return await runner.executeScriptAsync({ script, timeout: TASK_TIMEOUT_MS });
	} catch (err) {
		if (!(err instanceof TaskStallError)) {
			throw err;
		}

		return err.readResultAsync();
	}
}

async function awaitTaskAsync<T>(_context: TestContext, run: Promise<T>): Promise<T> {
	return run;
}
