import { skipOnRefusal, skipWhileQuotaLocked } from "@isentinel/roblox-runner/testing/unit";

import { type } from "arktype";
import * as fs from "node:fs";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import { createFixtureSandbox, runCliAsync } from "#test/helpers/e2e/helpers.ts";
import { LIVE_STARTUP_BUDGET_MS, MAXIMUM_SUBMIT_MS } from "#test/helpers/e2e/live-budgets.ts";
import {
	liveCredentials,
	liveEnvironment,
	liveQuotaLockout,
	skipUnlessLive,
} from "#test/helpers/e2e/live-gate.ts";
import { writeRbxtsJsProject } from "#test/helpers/e2e/rbxts-js-project.ts";
import { quotaUnlockTime } from "#test/setup/quota-skip.ts";

const LIVE_FIXTURE_PATH = path.resolve(__dirname, "../fixtures/live-place");

const PLACE_DIR = ".jest-roblox/place";
const FIXTURE_BOOT_PROBE_TIMEOUT_MS = 90_000;
const HOST_SETUP_ALLOWANCE_MS = 30_000;
const VITEST_CLEANUP_ALLOWANCE_MS = 5000;

const RECOVERY_DEADLINE_MS = LIVE_STARTUP_BUDGET_MS + HOST_SETUP_ALLOWANCE_MS;
const CLI_RUN_TIMEOUT_MS = MAXIMUM_SUBMIT_MS + FIXTURE_BOOT_PROBE_TIMEOUT_MS + RECOVERY_DEADLINE_MS;

const coverageEntrySchema = type({
	s: { "[string]": "number" },
});
const coverageReportSchema = type({
	"[string]": coverageEntrySchema,
});

const gameOutputEntrySchema = type({
	message: "string",
	messageType: "number",
	timestamp: "number",
});
const gameOutputSchema = type({
	"entries": gameOutputEntrySchema.array(),
	"package?": "string",
	"project": "string",
}).array();

const resultSchema = type({
	testResults: type({ testResults: type({ fullName: "string" }).array() }).array(),
});

const placeProjectSchema = type({
	tree: { ReplicatedStorage: { "PkgShared?": "object" } },
});

function readSharedMount(sandbox: string): object | undefined {
	const projectFile = path.join(sandbox, PLACE_DIR, "synthesized.project.json");
	return placeProjectSchema.assert(JSON.parse(fs.readFileSync(projectFile, "utf-8"))).tree
		.ReplicatedStorage.PkgShared;
}

describe("live pipeline", () => {
	it(
		"should run both mounts, capture game output, and report coverage in one run",
		async (context) => {
			context.expect.assertions(12);

			const { expect } = context;
			skipUnlessLive(context);
			const credentials = liveCredentials();
			assert(credentials !== undefined, "the live run has no credentials");
			skipWhileQuotaLocked(context, {
				apiKey: credentials.apiKey,
				store: liveQuotaLockout(),
			});

			const sandbox = createFixtureSandbox(LIVE_FIXTURE_PATH);
			writeRbxtsJsProject(sandbox);
			const gameOutputPath = path.join(sandbox, "game-output.json");
			const result = await runCliAsync(
				[
					"--backend",
					"open-cloud",
					"--config",
					"jest.config.ts",
					"--gameOutput",
					gameOutputPath,
					"--coverage",
					"--coverageReporters",
					"json",
					"--outputFile",
					"results.json",
				],
				{
					cwd: sandbox,
					env: liveEnvironment(),
					timeoutMs: CLI_RUN_TIMEOUT_MS,
				},
			);

			skipOnRefusal(context, quotaUnlockTime(result));

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
			expect(result.stdout, "both mounts ran").toContain("8 passed");
			expect(result.stdout, "shared mount reported").toContain("live-place-shared");
			expect(result.stdout, "server mount reported").toContain("live-place-server");

			expect(
				fs.existsSync(path.join(sandbox, "out/shared/jest.config.luau")),
				"no stub in the shared source mount",
			).toBeFalse();
			expect(
				fs.existsSync(path.join(sandbox, "out/server/jest.config.luau")),
				"no stub in the server source mount",
			).toBeFalse();
			expect(
				fs.existsSync(path.join(sandbox, ".jest-roblox/cache/out/shared/jest.config.luau")),
				"cache stub generated",
			).toBeTrue();

			const testNames = resultSchema
				.assert(JSON.parse(fs.readFileSync(path.join(sandbox, "results.json"), "utf-8")))
				.testResults.flatMap((file) => file.testResults)
				.map((test) => test.fullName);

			expect(testNames, "each title filled in placeholder order").toIncludeAllMembers([
				"shared example signs -1 as negative",
				"shared example signs 1 as positive",
			]);

			const gameOutput = gameOutputSchema.assert(
				JSON.parse(fs.readFileSync(gameOutputPath, "utf-8")),
			);

			expect(
				gameOutput.flatMap((group) => group.entries).map((entry) => entry.message),
				"native warn reached the dump",
			).toSatisfyAny((message) => message.includes("game-output marker"));

			const report = coverageReportSchema.assert(
				JSON.parse(
					fs.readFileSync(path.join(sandbox, "coverage", "coverage-final.json"), "utf-8"),
				),
			);

			expect(Object.keys(report), "coverage keyed by TypeScript source").toSatisfyAny(
				(key) => {
					return key.endsWith(".ts");
				},
			);
			expect(Object.values(report), "coverage counted an executed statement").toSatisfyAny(
				(entry) => Object.values(entry.s).some((count) => count > 0),
			);

			expect(readSharedMount(sandbox), "the place mounts the code").toStrictEqual({
				$path: "../coverage/out/shared",
			});
		},
		CLI_RUN_TIMEOUT_MS + VITEST_CLEANUP_ALLOWANCE_MS,
	);
});
