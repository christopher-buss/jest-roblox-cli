import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";

import { startFakeOpenCloudServerAsync } from "#test/helpers/integration/fake-open-cloud/fake-open-cloud.ts";
import {
	buildMixedOutput,
	buildPassingPayload,
	createFixtureSandbox,
	createOpenCloudEnvironment,
	createRbxtsFixtureSandbox,
	runCliAsync,
} from "#test/helpers/integration/helpers.ts";

const RBXTS_FIXTURE = path.resolve(__dirname, "../fixtures/rbxts-project");
const WORKSPACE_FIXTURE = path.resolve(__dirname, "../fixtures/workspace");

const NO_OPEN_CLOUD_CREDENTIALS = {
	JEST_ROBLOX_OPEN_CLOUD_API_KEY: undefined,
	JEST_ROBLOX_PLACE_ID: undefined,
	JEST_ROBLOX_UNIVERSE_ID: undefined,
	ROBLOX_OPEN_CLOUD_API_KEY: undefined,
	ROBLOX_PLACE_ID: undefined,
	ROBLOX_UNIVERSE_ID: undefined,
} as const satisfies Record<string, string | undefined>;

describe("sea config loading", () => {
	it("should load a `.ts` config under the SEA loader and run to completion", async ({
		expect,
	}) => {
		expect.assertions(2);

		const sandbox = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
		const server = await startFakeOpenCloudServerAsync([
			{
				jestOutput: buildMixedOutput(buildPassingPayload()),
			},
		]);

		const result = await runCliAsync([], {
			cwd: sandbox,
			env: { ...createOpenCloudEnvironment(server.baseUrl), JEST_ROBLOX_SEA: "true" },
		});

		expect(result.exitCode).toBe(0);
		expect(result.stdout).toContain("1 passed");
	});

	it("should enumerate and load every package's `.ts` config in workspace mode", async ({
		expect,
	}) => {
		expect.assertions(2);

		const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE);

		const result = await runCliAsync(
			["--workspace", "--packages=@e2e/foo,@e2e/bar", "--backend", "open-cloud"],
			{ cwd: sandbox, env: { ...NO_OPEN_CLOUD_CREDENTIALS, JEST_ROBLOX_SEA: "true" } },
		);

		expect(result.exitCode).toBeGreaterThan(0);
		expect(result.stderr).toContain("Missing: apiKey, universeId, placeId");
	});

	it("should reject typescript type tests before building or dispatching", async ({ expect }) => {
		expect.assertions(3);

		const sandbox = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
		writeFileSync(path.join(sandbox, "src/example.spec-d.ts"), "export {};\n");
		const server = await startFakeOpenCloudServerAsync([
			{
				jestOutput: buildMixedOutput(buildPassingPayload()),
			},
		]);

		const result = await runCliAsync(["--typecheck"], {
			cwd: sandbox,
			env: { ...createOpenCloudEnvironment(server.baseUrl), JEST_ROBLOX_SEA: "true" },
		});

		expect(result.exitCode).toBeGreaterThan(0);
		expect(result.stderr).toContain("--typecheck is not available in the standalone binary");
		expect(server.calls).toBeEmpty();
	});
});
