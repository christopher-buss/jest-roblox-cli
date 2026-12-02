import { type } from "arktype";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "vitest";

import { startFakeOpenCloudServerAsync } from "#test/helpers/integration/fake-open-cloud/fake-open-cloud.ts";
import {
	buildPassingJestOutput,
	createFixtureSandbox,
	createOpenCloudEnvironment,
	readJsonSync,
	rojoOnPath,
	RUN_TIMEOUT_MS,
	runCliAsync,
} from "#test/helpers/integration/helpers.ts";

const WORKSPACE_FIXTURE_PATH = path.resolve(__dirname, "../fixtures/workspace");

const manifestFilesSchema = type({ files: "object" });

interface VendoredMountOverrides {
	luauRoots?: Array<string>;
	test?: {
		collectCoverageFrom?: Array<string>;
		coveragePathIgnorePatterns?: Array<string>;
	};
}

function readManifestFileKeys(manifestPath: string): Array<string> {
	const manifest = manifestFilesSchema.assert(readJsonSync(manifestPath));
	return Object.keys(manifest.files);
}

function writeVendoredMountConfig(sandbox: string, overrides: VendoredMountOverrides): void {
	const config = {
		...(overrides.luauRoots === undefined ? {} : { luauRoots: overrides.luauRoots }),
		rojoProject: "test.project.json",
		rootDir: ".",
		test: {
			passWithNoTests: true,
			projects: [
				{
					test: {
						displayName: "@e2e/vendored-mount",
						include: ["src/**/*.spec.luau"],
					},
				},
			],
			...overrides.test,
		},
	};
	const serialized = JSON.stringify(config, undefined, "\t");
	fs.writeFileSync(
		path.join(sandbox, "packages/vendored-mount/jest.config.ts"),
		`export default ${serialized};\n`,
	);
}

async function runVendoredMountCoverageAsync(sandbox: string) {
	const server = await startFakeOpenCloudServerAsync([
		{
			jestOutput: buildPassingJestOutput(),
			pkg: "@e2e/vendored-mount",
			project: "@e2e/vendored-mount",
		},
	]);

	const result = await runCliAsync(
		["--workspace", "--packages=@e2e/vendored-mount", "--coverage", "--backend", "open-cloud"],
		{
			cwd: sandbox,
			env: createOpenCloudEnvironment(server.baseUrl),
			timeoutMs: RUN_TIMEOUT_MS,
		},
	);

	return { result, server };
}

function vendoredMountShadowRoot(sandbox: string): string {
	return path.join(sandbox, ".jest-roblox/workspace/@e2e-vendored-mount/coverage");
}

function readVendoredShadow(sandbox: string) {
	const shadowRoot = vendoredMountShadowRoot(sandbox);
	const manifestFileKeys = readManifestFileKeys(path.join(shadowRoot, "coverage-manifest.json"));

	return {
		hasSourceRoot: fs.existsSync(path.join(shadowRoot, "src/init.luau")),
		hasVendoredMount: fs.existsSync(path.join(shadowRoot, "vendored-packages")),
		manifestListsVendored: manifestFileKeys.some((key) => key.includes("/vendored-packages/")),
	};
}

describe("workspace coverage: $path mounts specs alongside helpers", () => {
	it.skipIf(!rojoOnPath())(
		"should preserve spec files in the shadow and reach backend dispatch",
		async ({ expect }) => {
			expect.assertions(4);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);

			const server = await startFakeOpenCloudServerAsync([
				{
					jestOutput: buildPassingJestOutput(),
					pkg: "@e2e/nested",
					project: "@e2e/nested",
				},
			]);

			const result = await runCliAsync(
				["--workspace", "--packages=@e2e/nested", "--coverage", "--backend", "open-cloud"],
				{
					cwd: sandbox,
					env: createOpenCloudEnvironment(server.baseUrl),
					timeoutMs: RUN_TIMEOUT_MS,
				},
			);

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);

			const shadowSpecPath = path.join(
				sandbox,
				".jest-roblox/workspace/@e2e-nested/coverage/out-test/src/nested.spec.luau",
			);

			expect(fs.existsSync(shadowSpecPath)).toBeTrue();

			expect(server.uploadCount).toBe(1);
			expect(server.requests).toHaveLength(1);
		},
		RUN_TIMEOUT_MS + 5000,
	);
});

describe("workspace coverage: collectCoverageFrom scopes instrumentation", () => {
	it.skipIf(!rojoOnPath())(
		"should mirror an out-of-universe file verbatim and leave it out of the manifest",
		async ({ expect }) => {
			expect.assertions(5);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);
			const extraSource = "return 2\n";
			fs.writeFileSync(
				path.join(sandbox, "packages/vendored-mount/src/extra.luau"),
				extraSource,
			);
			writeVendoredMountConfig(sandbox, {
				luauRoots: ["src"],
				test: { collectCoverageFrom: ["src/init.luau"] },
			});

			const { result } = await runVendoredMountCoverageAsync(sandbox);

			expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);

			const shadowRoot = vendoredMountShadowRoot(sandbox);
			const shadowExtra = path.join(shadowRoot, "src/extra.luau");

			expect(fs.existsSync(shadowExtra)).toBeTrue();
			expect(fs.readFileSync(shadowExtra, "utf-8")).toBe(extraSource);

			const manifestFileKeys = readManifestFileKeys(
				path.join(shadowRoot, "coverage-manifest.json"),
			);

			expect(manifestFileKeys.some((key) => key.endsWith("/src/init.luau"))).toBeTrue();
			expect(manifestFileKeys.some((key) => key.endsWith("/src/extra.luau"))).toBeFalse();
		},
		RUN_TIMEOUT_MS + 5000,
	);
});

describe("workspace coverage: multi-$path rojo tree honors per-pkg luauRoots", () => {
	it.skipIf(!rojoOnPath()).for([
		{
			name: "should instrument only the luauRoot-listed mounts, skipping vendored $path dirs",
			configure: (_sandbox: string) => {},
		},
		{
			name: "should respect per-package coveragePathIgnorePatterns over workspace defaults",
			configure: (sandbox: string) => {
				writeVendoredMountConfig(sandbox, {
					test: { coveragePathIgnorePatterns: ["**/vendored-packages/**"] },
				});
			},
		},
	])("$name", { timeout: RUN_TIMEOUT_MS + 5000 }, async ({ configure }, { expect }) => {
		expect.assertions(5);

		const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);
		configure(sandbox);

		const { result, server } = await runVendoredMountCoverageAsync(sandbox);

		expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(0);

		const shadow = readVendoredShadow(sandbox);

		expect(shadow.hasSourceRoot).toBeTrue();
		expect(shadow.hasVendoredMount).toBeFalse();
		expect(shadow.manifestListsVendored).toBeFalse();
		expect(server.uploadCount).toBe(1);
	});
});
