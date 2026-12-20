import * as path from "node:path";
import { describe, it } from "vitest";

import { createFixtureSandbox, runCliAsync } from "#test/helpers/e2e/helpers.ts";
import { writeRbxtsJsProject } from "#test/helpers/e2e/rbxts-js-project.ts";
import { hostStudioEnvironment } from "#test/helpers/e2e/workspace-studio-host.ts";

const LIVE_FIXTURE_PATH = path.resolve(__dirname, "../fixtures/live-place");

describe("studio-mcp smoke", () => {
	it("should report every live-place test as passed from one Headless Studio place", async ({
		expect,
		task,
	}) => {
		expect.assertions(2);

		const sandbox = createFixtureSandbox(LIVE_FIXTURE_PATH);
		writeRbxtsJsProject(sandbox);

		const result = await runCliAsync(
			["--backend", "studio-mcp", "--config", "jest.config.ts"],
			{
				cwd: sandbox,
				env: hostStudioEnvironment(),
				timeoutMs: task.timeout,
			},
		);

		expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
		expect(result.stdout).toMatch(/Tests\s+8 passed/);
	});
});
