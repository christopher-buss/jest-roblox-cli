import { type } from "arktype";
import path from "node:path";
import { describe, it } from "vitest";

import { startFakeOpenCloudServerAsync } from "#test/helpers/integration/fake-open-cloud/fake-open-cloud.ts";
import {
	buildMixedOutput,
	buildPassingPayload,
	createOpenCloudEnvironment,
	createRbxtsFixtureSandbox,
	runCliAsync,
} from "#test/helpers/integration/helpers.ts";

const RBXTS_FIXTURE = path.resolve(__dirname, "../fixtures/rbxts-project");

const jsonResultSchema = type({
	numPassedTests: "number",
	numTotalTests: "number",
	success: "boolean",
	testResults: "object[]",
});

describe("--formatters json stream isolation", () => {
	it("should emit only JSON on stdout and keep human-facing logs on stderr", async ({
		expect,
	}) => {
		expect.assertions(5);

		const sandbox = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
		const server = await startFakeOpenCloudServerAsync([
			{
				jestOutput: buildMixedOutput(buildPassingPayload()),
			},
		]);

		const result = await runCliAsync(["--backend", "auto", "--formatters", "json"], {
			cwd: sandbox,
			env: createOpenCloudEnvironment(server.baseUrl),
		});

		expect(result.exitCode).toBe(0);
		expect(result.stdout.trimStart().startsWith("{")).toBeTrue();

		const parsed = jsonResultSchema.assert(JSON.parse(result.stdout));

		expect(parsed.success).toBeTrue();
		expect(parsed.numPassedTests).toBe(1);
		expect(result.stderr).toContain("Backend: open-cloud");
	});
});
