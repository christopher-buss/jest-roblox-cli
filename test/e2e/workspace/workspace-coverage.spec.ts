import { type } from "arktype";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "vitest";

import { startFakeOpenCloudServerAsync } from "#test/helpers/e2e/fake-open-cloud/fake-open-cloud.ts";
import {
	buildPassingJestOutput,
	createFixtureSandbox,
	createOpenCloudEnvironment,
	readJsonSync,
	RUN_TIMEOUT_MS,
	runCliAsync,
} from "#test/helpers/e2e/helpers.ts";

const WORKSPACE_FIXTURE_PATH = path.resolve(__dirname, "../fixtures/workspace");
const AUTHORED_FIXTURES_PATH = path.resolve(__dirname, "../../fixtures/authored-coverage");
const MIXED_SHADOW = ".jest-roblox/workspace/@e2e-mixed/coverage/out";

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

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function writeMixedPackage(sandbox: string, map: string): void {
	const root = path.join(sandbox, "packages/mixed");
	const luau = fs.readFileSync(
		path.join(AUTHORED_FIXTURES_PATH, "sloptor/branches.luau"),
		"utf-8",
	);
	const source = fs.readFileSync(path.join(AUTHORED_FIXTURES_PATH, "src/branches.ts"), "utf-8");
	const files: Record<string, string> = {
		"out/branches.luau": luau,
		"out/branches.luau.map": map,
		"out/mixed.spec.luau": "return nil\n",
		"out/switch.luau":
			'local function pick(value)\n\tif value == "a" then\n\t\treturn 1\n\tend\n\treturn 0\nend\nreturn { pick = pick }\n',
		"package.json": JSON.stringify({
			name: "@e2e/mixed",
			private: true,
			type: "module",
			version: "0.0.0",
		}),
		"src/branches.ts": source,
		"test.project.json": JSON.stringify({
			name: "mixed-test",
			tree: { $className: "DataModel", ReplicatedStorage: { Mixed: { $path: "out" } } },
		}),
	};
	for (const [relative, contents] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
		fs.writeFileSync(path.join(root, relative), contents);
	}

	const coverageOwnership = {
		complete: true,
		files: [
			{ origin: "native", path: "out/switch.luau" },
			{
				origin: "generated",
				path: "out/branches.luau",
				sha256: sha256(luau),
				source: { path: "src/branches.ts", sha256: sha256(source) },
				sourceMap: { path: "out/branches.luau.map", sha256: sha256(map) },
			},
		],
	};
	fs.writeFileSync(
		path.join(root, "jest.config.ts"),
		`export default ${JSON.stringify({
			luauRoots: ["out"],
			rojoProject: "test.project.json",
			test: { coverageOwnership, passWithNoTests: true },
		})};\n`,
	);
}

async function runMixedCoverageAsync(sandbox: string): Promise<Record<string, number>> {
	const server = await startFakeOpenCloudServerAsync([
		{ jestOutput: buildPassingJestOutput(), pkg: "@e2e/mixed", project: "@e2e/mixed" },
	]);
	const result = await runCliAsync(
		["--workspace", "--packages=@e2e/mixed", "--coverage", "--backend", "open-cloud"],
		{
			cwd: sandbox,
			env: createOpenCloudEnvironment(server.baseUrl),
			timeoutMs: RUN_TIMEOUT_MS,
		},
	);
	if (result.exitCode !== 0) {
		throw new Error(`stderr: ${result.stderr}\nstdout: ${result.stdout}`);
	}

	return Object.fromEntries(
		["branches.luau", "switch.luau"].map((name) => {
			return [name, fs.statSync(path.join(sandbox, MIXED_SHADOW, name)).mtimeMs];
		}),
	);
}

describe("workspace-coverage", () => {
	describe("workspace coverage: $path mounts specs alongside helpers", () => {
		it(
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
					[
						"--workspace",
						"--packages=@e2e/nested",
						"--coverage",
						"--backend",
						"open-cloud",
					],
					{
						cwd: sandbox,
						env: createOpenCloudEnvironment(server.baseUrl),
						timeoutMs: RUN_TIMEOUT_MS,
					},
				);

				expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(
					0,
				);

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
		it(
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

				expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(
					0,
				);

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
		it.for([
			{
				name: "instrument only the luauRoot-listed mounts, skipping vendored $path dirs",
				configure: (_sandbox: string) => {},
			},
			{
				name: "respect per-package coveragePathIgnorePatterns over workspace defaults",
				configure: (sandbox: string) => {
					writeVendoredMountConfig(sandbox, {
						test: { coveragePathIgnorePatterns: ["**/vendored-packages/**"] },
					});
				},
			},
		])(
			"should $name",
			{ timeout: RUN_TIMEOUT_MS + 5000 },
			async ({ configure }, { expect }) => {
				expect.assertions(5);

				const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);
				configure(sandbox);

				const { result, server } = await runVendoredMountCoverageAsync(sandbox);

				expect(result.exitCode, `stderr: ${result.stderr}\nstdout: ${result.stdout}`).toBe(
					0,
				);

				const shadow = readVendoredShadow(sandbox);

				expect(shadow.hasSourceRoot).toBeTrue();
				expect(shadow.hasVendoredMount).toBeFalse();
				expect(shadow.manifestListsVendored).toBeFalse();
				expect(server.uploadCount).toBe(1);
			},
		);
	});

	describe("workspace coverage: declared file origins", () => {
		it(
			"should reuse both twins of a mixed package and rebuild only the one whose map changed",
			async ({ expect }) => {
				expect.assertions(3);

				const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);
				const map = fs.readFileSync(
					path.join(AUTHORED_FIXTURES_PATH, "sloptor/branches.luau.map"),
					"utf-8",
				);
				writeMixedPackage(sandbox, map);
				const fresh = await runMixedCoverageAsync(sandbox);
				const reused = await runMixedCoverageAsync(sandbox);
				writeMixedPackage(
					sandbox,
					map.replace('"file":"branches.luau"', '"file":"renamed.luau"'),
				);
				const changed = await runMixedCoverageAsync(sandbox);

				expect(reused).toStrictEqual(fresh);
				expect(changed["switch.luau"]).toBe(fresh["switch.luau"]);
				expect(changed["branches.luau"]).not.toBe(fresh["branches.luau"]);
			},
			3 * RUN_TIMEOUT_MS + 5000,
		);
	});
});
