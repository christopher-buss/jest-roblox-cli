import { PLACE_MISMATCH } from "@isentinel/roblox-runner/testing/unit";

import * as fs from "node:fs";
import * as path from "node:path";
import { assert, describe, it } from "vitest";

import { descendants, readPlaceTree } from "#test/helpers/e2e/place-tree.ts";
import {
	isTaskCreatePost,
	startFakeOpenCloudServerAsync,
	TASK_CREATE_SUFFIX,
} from "#test/helpers/integration/fake-open-cloud/fake-open-cloud.ts";
import {
	buildMixedOutput,
	buildPassingPayload,
	createOpenCloudEnvironment,
	createRbxtsFixtureSandbox,
	rojoOnPath,
	runCliAsync,
} from "#test/helpers/integration/helpers.ts";

const RBXTS_FIXTURE = path.resolve(__dirname, "../fixtures/rbxts-project");
const PLACE_FILE = "game.rbxlx";

const XML_PLACE_CONFIG = `import { defineConfig } from "@isentinel/jest-roblox";

export default defineConfig({
	placeFile: "./${PLACE_FILE}",
	rojoProject: "default.project.json",
	test: {
		projects: [
			{
				test: {
					displayName: "rbxts-e2e",
					include: ["src/**/*.spec.ts"],
					outDir: "out",
				},
			},
		],
	},
});
`;

const EXACT_VERSION_TASKS = `/places/456/versions/1${TASK_CREATE_SUFFIX}`;

describe.skipIf(!rojoOnPath())("an ordinary Open Cloud run on a Shared Place", () => {
	it("should upload one complete place and pin the probe and the tests to its version", async ({
		expect,
	}) => {
		expect.assertions(5);

		const sandbox = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
		fs.writeFileSync(path.join(sandbox, "jest.config.ts"), XML_PLACE_CONFIG);
		const server = await startFakeOpenCloudServerAsync([
			{ jestOutput: buildMixedOutput(buildPassingPayload()) },
		]);

		const result = await runCliAsync([], {
			cwd: sandbox,
			env: createOpenCloudEnvironment(server.baseUrl),
		});

		expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
		expect(server.uploadCount).toBe(1);

		const placeNames = descendants(readPlaceTree(path.join(sandbox, PLACE_FILE))).map(
			(node) => node.name,
		);

		expect(placeNames).toContain("example.spec");

		const taskPosts = server.calls.filter(isTaskCreatePost);

		expect(taskPosts.map((call) => call.url)).toStrictEqual([
			expect.stringContaining(EXACT_VERSION_TASKS),
			expect.stringContaining(EXACT_VERSION_TASKS),
		]);

		const submit = server.requests[0];
		assert(submit !== undefined, "expected the run to submit a test task");

		expect(submit.script).not.toContain(PLACE_MISMATCH);
	});

	it.for([
		{
			cause: "an uncertain create",
			failure: { body: { code: "INTERNAL", message: "unknown exception" }, status: 500 },
		},
		{
			cause: "a dmaas concurrency refusal",
			failure: {
				body: {
					code: "RESOURCE_EXHAUSTED",
					message: "Too many concurrent task creation requests for this place",
				},
				headers: { "retry-after": "0" },
				status: 429,
			},
		},
	])("should create one test task after $cause", async ({ failure }, { expect }) => {
		expect.assertions(2);

		const sandbox = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
		const server = await startFakeOpenCloudServerAsync(
			[{ jestOutput: buildMixedOutput(buildPassingPayload()) }],
			{ submitFailures: [failure] },
		);

		const result = await runCliAsync([], {
			cwd: sandbox,
			env: createOpenCloudEnvironment(server.baseUrl),
		});

		expect(result.exitCode).not.toBe(0);
		expect(server.requests).toHaveLength(1);
	});

	it("should fail at once as an infrastructure error with the unlock time when a refusal outlasts the minute window", async ({
		expect,
	}) => {
		expect.assertions(5);

		const sandbox = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
		const server = await startFakeOpenCloudServerAsync(
			[{ jestOutput: buildMixedOutput(buildPassingPayload()) }],
			{
				submitFailures: [
					{
						body: { code: "RESOURCE_EXHAUSTED", message: "dmaas (Too Many Requests)" },
						headers: { "retry-after": "1856", "x-ratelimit-remaining": "3" },
						status: 429,
					},
				],
			},
		);

		const result = await runCliAsync([], {
			cwd: sandbox,
			env: createOpenCloudEnvironment(server.baseUrl),
		});
		const output = `${result.stdout}\n${result.stderr}`;

		expect(result.exitCode).toBe(3);
		expect(server.requests).toHaveLength(1);
		expect(output).toContain("Roblox Infrastructure Error");
		expect(output).toMatch(
			/longer than its per-minute limit; this account can create tasks again at \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/,
		);
		expect(output).toContain("retry-after: 1856");
	});

	it("should refuse a later run without a task create while a recorded refusal lasts", async ({
		expect,
	}) => {
		expect.assertions(4);

		const quotaStateDirectory = path.join(createRbxtsFixtureSandbox(RBXTS_FIXTURE), "quota");
		const quotaState = { JEST_ROBLOX_QUOTA_STATE_DIR: quotaStateDirectory };

		const refusing = await startFakeOpenCloudServerAsync(
			[{ jestOutput: buildMixedOutput(buildPassingPayload()) }],
			{
				submitFailures: [
					{
						body: { code: "RESOURCE_EXHAUSTED", message: "dmaas (Too Many Requests)" },
						headers: { "retry-after": "1856" },
						status: 429,
					},
				],
			},
		);
		await runCliAsync([], {
			cwd: createRbxtsFixtureSandbox(RBXTS_FIXTURE),
			env: { ...createOpenCloudEnvironment(refusing.baseUrl), ...quotaState },
		});
		const server = await startFakeOpenCloudServerAsync([
			{ jestOutput: buildMixedOutput(buildPassingPayload()) },
		]);

		const result = await runCliAsync([], {
			cwd: createRbxtsFixtureSandbox(RBXTS_FIXTURE),
			env: { ...createOpenCloudEnvironment(server.baseUrl), ...quotaState },
		});

		expect(result.exitCode, `stderr: ${result.stderr}`).toBe(3);
		expect(server.requests).toBeEmpty();
		expect(result.stderr).toContain("kind: create-quota");
		expect(result.stderr).toMatch(/unlockTime: \d{4}-\d{2}-\d{2}T/);
	});

	it("should retry a create the edge rate limit refused before dmaas saw it", async ({
		expect,
	}) => {
		expect.assertions(2);

		const sandbox = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
		const server = await startFakeOpenCloudServerAsync(
			[{ jestOutput: buildMixedOutput(buildPassingPayload()) }],
			{
				submitFailures: [
					{
						body: { errors: [{ code: 0, message: "" }] },
						headers: { "retry-after": "0", "x-envoy-ratelimited": "true" },
						status: 429,
					},
				],
			},
		);

		const result = await runCliAsync([], {
			cwd: sandbox,
			env: createOpenCloudEnvironment(server.baseUrl),
		});

		expect(result.exitCode, `stderr: ${result.stderr}`).toBe(0);
		expect(server.requests).toHaveLength(2);
	});
});
