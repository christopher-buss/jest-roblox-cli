import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "vitest";

import { startFakeOpenCloudServerAsync } from "#test/helpers/integration/fake-open-cloud/fake-open-cloud.ts";
import {
	buildPassingJestOutput,
	createFixtureSandbox,
	createOpenCloudEnvironment,
	rojoOnPath,
	runCliAsync,
} from "#test/helpers/integration/helpers.ts";

const WORKSPACE_FIXTURE_PATH = path.resolve(__dirname, "../fixtures/workspace");

async function runOpenCloudWorkspaceAsync(
	sandbox: string,
	packageName: string,
	packagesArgument: string,
) {
	const server = await startFakeOpenCloudServerAsync([
		{
			jestOutput: buildPassingJestOutput(),
			pkg: packageName,
			project: path.basename(packageName),
		},
	]);

	const result = await runCliAsync(
		["--workspace", `--packages=${packagesArgument}`, "--backend", "open-cloud"],
		{
			cwd: sandbox,
			env: createOpenCloudEnvironment(server.baseUrl),
			timeoutMs: 60_000,
		},
	);

	return { result, server };
}

describe("workspace --parallel work-stealing", () => {
	it.skipIf(!rojoOnPath())(
		"should fan results across N parallel tasks and write each package's snapshots",
		async ({ expect }) => {
			expect.assertions(7);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);
			const fooSnapshot = "-- @e2e/foo snapshot body\nreturn { pkg = 'foo' }\n";
			const barSnapshot = "-- @e2e/bar snapshot body\nreturn { pkg = 'bar' }\n";

			const server = await startFakeOpenCloudServerAsync([
				{
					jestOutput: buildPassingJestOutput({
						"ReplicatedStorage/Foo/__snapshots__/hal-165.spec.snap.luau": fooSnapshot,
					}),
					pkg: "@e2e/foo",
					project: "foo",
				},
				{
					jestOutput: buildPassingJestOutput({
						"ReplicatedStorage/Bar/__snapshots__/hal-165.spec.snap.luau": barSnapshot,
					}),
					pkg: "@e2e/bar",
					project: "bar",
				},
			]);

			const result = await runCliAsync(
				[
					"--workspace",
					"--packages=@e2e/foo,@e2e/bar",
					"--parallel=2",
					"--updateSnapshot",
					"--backend",
					"open-cloud",
				],
				{
					cwd: sandbox,
					env: createOpenCloudEnvironment(server.baseUrl),
					timeoutMs: 60_000,
				},
			);

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
			expect(result.stderr).not.toContain("Cannot write snapshots - no rojo project found");
			expect(server.queueAdds.map((entry) => entry.value)).toIncludeAllMembers([
				{ pkg: "@e2e/foo", project: "foo" },
				{ pkg: "@e2e/bar", project: "bar" },
			]);
			expect(server.requests).toHaveLength(2);

			const queueIds = server.requests.map(
				(request) => /"queueId":"([^"]+)"/.exec(request.script)![1]!,
			);

			const uniqueQueueIds = new Set(queueIds);

			expect(uniqueQueueIds.size).toBe(1);
			expect(server.uploadCount).toBe(1);

			expect({
				bar: fs.readFileSync(
					path.join(sandbox, "packages/bar/src/__snapshots__/hal-165.spec.snap.luau"),
					"utf-8",
				),
				foo: fs.readFileSync(
					path.join(sandbox, "packages/foo/src/__snapshots__/hal-165.spec.snap.luau"),
					"utf-8",
				),
			}).toStrictEqual({ bar: barSnapshot, foo: fooSnapshot });
		},
		60_000,
	);
});

describe("workspace synthesizer $path-mounted parent virtualization", () => {
	it.skipIf(!rojoOnPath())(
		"should reach backend dispatch when stubMount targets a sub-directory of a $path-mounted parent",
		async ({ expect }) => {
			expect.assertions(4);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);

			const { result, server } = await runOpenCloudWorkspaceAsync(
				sandbox,
				"@e2e/nested",
				"@e2e/nested",
			);

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
			expect(result.stderr).not.toContain("does not resolve in synthesized tree");
			expect(server.requests).toHaveLength(1);
			expect(server.uploadCount).toBe(1);
		},
		60_000,
	);
});

describe("workspace synthesizer zero-test project tolerance", () => {
	it.skipIf(!rojoOnPath())(
		"should not emit stubMounts for projects with no discovered tests",
		async ({ expect }) => {
			expect.assertions(4);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);

			const { result, server } = await runOpenCloudWorkspaceAsync(
				sandbox,
				"@e2e/foo",
				"@e2e/foo,@e2e/empty-tests",
			);

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
			expect(result.stderr).not.toContain("does not resolve in synthesized tree");
			expect(server.requests).toHaveLength(1);
			expect(server.uploadCount).toBe(1);
		},
		60_000,
	);
});

describe("workspace pre-flight cleanup of leftover own-stubs", () => {
	it.skipIf(!rojoOnPath())(
		"should delete marker-bearing source-tree stubs left by a prior multi-project run",
		async ({ expect }) => {
			expect.assertions(4);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);
			const leftoverPath = path.join(sandbox, "packages/foo/src/jest.config.luau");
			fs.writeFileSync(
				leftoverPath,
				"-- Auto-generated by jest-roblox (do not edit)\nreturn {}\n",
			);

			const server = await startFakeOpenCloudServerAsync([
				{ jestOutput: buildPassingJestOutput(), pkg: "@e2e/foo", project: "foo" },
			]);

			const result = await runCliAsync(
				["--workspace", "--packages=@e2e/foo", "--backend", "open-cloud"],
				{
					cwd: sandbox,
					env: createOpenCloudEnvironment(server.baseUrl),
					timeoutMs: 60_000,
				},
			);

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
			expect(fs.existsSync(leftoverPath)).toBeFalse();
			expect(result.stderr).toContain("cleaned 1 leftover stub(s) from @e2e/foo");
			expect(server.requests).toHaveLength(1);
		},
		60_000,
	);
});

describe("workspace bare enumeration", () => {
	it.skipIf(!rojoOnPath())(
		"should select every package the exclude leaves and skip one with no jest.config",
		async ({ expect }) => {
			expect.assertions(5);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);
			fs.writeFileSync(
				path.join(sandbox, "jest.config.ts"),
				[
					"export default {",
					"\tworkspace: {",
					"\t\texclude: [",
					'\t\t\t"packages/bar",',
					'\t\t\t"packages/empty-tests",',
					'\t\t\t"packages/foo",',
					'\t\t\t"packages/luau-typed",',
					'\t\t\t"packages/luau-typed-broken",',
					'\t\t\t"packages/typed",',
					'\t\t\t"packages/typed-broken",',
					'\t\t\t"packages/vendored-mount",',
					"\t\t],",
					"\t},",
					"};",
					"",
				].join("\n"),
			);

			const server = await startFakeOpenCloudServerAsync([
				{
					jestOutput: buildPassingJestOutput(),
					pkg: "@e2e/nested",
					project: "@e2e/nested",
				},
			]);

			const result = await runCliAsync(["--workspace", "--backend", "open-cloud"], {
				cwd: sandbox,
				env: createOpenCloudEnvironment(server.baseUrl),
				timeoutMs: 60_000,
			});

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
			expect(server.requests).toHaveLength(1);
			expect(server.requests[0]!.script).toContain('"pkg":"@e2e/nested"');
			expect(server.requests[0]!.script).not.toContain("@e2e/foo");
			expect(server.requests[0]!.script).toContain('"runnerTimeoutMs":12000');
		},
		60_000,
	);
});

describe("workspace positional file scoping", () => {
	it.skipIf(!rojoOnPath())(
		"should dispatch only the package that owns a relative positional file",
		async ({ expect }) => {
			expect.assertions(4);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);

			const server = await startFakeOpenCloudServerAsync([
				{ jestOutput: buildPassingJestOutput(), pkg: "@e2e/foo", project: "foo" },
			]);

			const result = await runCliAsync(
				["--workspace", "packages/foo/src/foo.spec.luau", "--backend", "open-cloud"],
				{
					cwd: sandbox,
					env: createOpenCloudEnvironment(server.baseUrl),
					timeoutMs: 60_000,
				},
			);

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);
			expect(server.requests).toHaveLength(1);
			expect(server.requests[0]!.script).toContain('"pkg":"@e2e/foo"');
			expect(server.requests[0]!.script).not.toContain("@e2e/bar");
		},
		60_000,
	);
});
