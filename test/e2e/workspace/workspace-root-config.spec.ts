import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "vitest";

import { startFakeOpenCloudServerAsync } from "#test/helpers/integration/fake-open-cloud/fake-open-cloud.ts";
import {
	buildPassingJestOutput,
	createFixtureSandbox,
	createOpenCloudEnvironment,
	rojoOnPath,
	RUN_TIMEOUT_MS,
	runCliAsync,
} from "#test/helpers/integration/helpers.ts";

const WORKSPACE_FIXTURE_PATH = path.resolve(__dirname, "../fixtures/workspace");

const HOSTILE_ROOT_CONFIG = [
	"export default {",
	'\tformatters: ["json"],',
	'\toutputFile: "hostile-output.json",',
	"\ttest: {",
	"\t\tcollectCoverage: true,",
	'\t\tcollectCoverageFrom: ["src/server/**/ecs/**"],',
	'\t\tcoverageDirectory: "hostile-coverage",',
	'\t\tcoverageReporters: ["cobertura"],',
	"\t\tcoverageThreshold: { statements: 99 },",
	"\t\tsilent: true,",
	"\t},",
	"};",
	"",
].join("\n");

const CLI_ARGUMENTS = [
	"--workspace",
	"--packages=@e2e/nested",
	"--coverage",
	"--backend",
	"open-cloud",
	"--no-upload-cache",
];

interface RunSnapshot {
	exitCode: number;
	files: Array<string>;
	stderr: string;
	stdout: string;
}

function listFiles(sandbox: string): Array<string> {
	const found: Array<string> = [];
	const entries = fs.readdirSync(sandbox, { recursive: true, withFileTypes: true });
	for (const entry of entries) {
		if (!entry.isFile()) {
			continue;
		}

		const absolute = path.join(entry.parentPath, entry.name);
		found.push(path.relative(sandbox, absolute).replaceAll("\\", "/"));
	}

	return found.filter((file) => file !== "jest.config.ts").sort();
}

function normalizeOutput(text: string): string {
	return text
		.replaceAll(/\d{2}:\d{2}:\d{2}/g, "<clock>")
		.replaceAll(/\d+(?:\.\d+)?\s?(?:ms|s)\b/g, "<time>")
		.replaceAll(/127\.0\.0\.1:\d+/g, "<host>")
		.replaceAll(/\(node:\d+\)/g, "(node:<pid>)")
		.replaceAll(/\.ts\?_\d+/g, ".ts?_<n>");
}

async function runWorkspaceAsync(sandbox: string): Promise<RunSnapshot> {
	const server = await startFakeOpenCloudServerAsync([
		{ jestOutput: buildPassingJestOutput(), pkg: "@e2e/nested", project: "@e2e/nested" },
	]);

	const result = await runCliAsync(CLI_ARGUMENTS, {
		cwd: sandbox,
		env: createOpenCloudEnvironment(server.baseUrl),
		timeoutMs: RUN_TIMEOUT_MS,
	});

	return {
		exitCode: result.exitCode,
		files: listFiles(sandbox),
		stderr: normalizeOutput(result.stderr),
		stdout: normalizeOutput(result.stdout),
	};
}

describe("workspace run vs a config at the invocation directory", () => {
	it.skipIf(!rojoOnPath())(
		"should produce the same output, files, and exit code with a hostile root config",
		async ({ expect }) => {
			expect.assertions(5);

			const sandbox = createFixtureSandbox(WORKSPACE_FIXTURE_PATH);

			const bare = await runWorkspaceAsync(sandbox);

			expect(bare.exitCode, `stderr: ${bare.stderr}\nstdout: ${bare.stdout}`).toBe(0);

			fs.writeFileSync(path.join(sandbox, "jest.config.ts"), HOSTILE_ROOT_CONFIG);
			const hostile = await runWorkspaceAsync(sandbox);

			expect(hostile.stdout).toBe(bare.stdout);
			expect(hostile.stderr).toBe(bare.stderr);
			expect(hostile.files).toStrictEqual(bare.files);
			expect(hostile.exitCode).toBe(bare.exitCode);
		},
		RUN_TIMEOUT_MS * 2 + 5000,
	);
});
