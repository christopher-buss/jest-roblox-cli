import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assert, onTestFinished } from "vitest";

import { startFakeOpenCloudServerAsync } from "#test/helpers/integration/fake-open-cloud/fake-open-cloud.ts";
import {
	buildPassingJestOutput,
	createOpenCloudEnvironment,
	RUN_TIMEOUT_MS,
	runCliAsync,
} from "#test/helpers/integration/helpers.ts";
import { createSandboxDirectory } from "#test/helpers/integration/sandbox-root.ts";

export interface WorkspacePackage {
	name: string;
	config?: Record<string, unknown>;
	files: Record<string, string>;
	tree: Record<string, unknown>;
}

export interface SynthesizedWorkspace {
	projectPath: string;
	root: string;
}

export async function synthesizeWorkspaceAsync({
	args = [],
	files = {},
	packages,
}: {
	args?: Array<string>;
	files?: Record<string, string>;
	packages: Array<WorkspacePackage>;
}): Promise<SynthesizedWorkspace> {
	const root = createSandboxDirectory();
	onTestFinished(() => {
		rmSync(root, { force: true, recursive: true });
	});

	writeWorkspace({ files, packages, root });

	const server = await startFakeOpenCloudServerAsync(
		packages.map(({ name }) => {
			return { jestOutput: buildPassingJestOutput(), pkg: name, project: name };
		}),
	);
	const result = await runCliAsync(
		[
			"--workspace",
			`--packages=${packages.map(({ name }) => name).join(",")}`,
			"--backend",
			"open-cloud",
			`--parallel=${packages.length.toString()}`,
			...args,
		],
		{ cwd: root, env: createOpenCloudEnvironment(server.baseUrl), timeoutMs: RUN_TIMEOUT_MS },
	);
	assert(result.exitCode === 0, `stderr: ${result.stderr}\nstdout: ${result.stdout}`);

	return {
		projectPath: path.join(root, ".jest-roblox/workspace/synthesized.project.json"),
		root,
	};
}

export function buildRbxlx(projectPath: string): string {
	const placeFile = path.join(path.dirname(projectPath), "place.rbxlx");
	execFileSync("rojo", ["build", projectPath, "-o", placeFile], {
		stdio: "pipe",
		timeout: 30_000,
		windowsHide: true,
	});
	return placeFile;
}

function writeFiles(directory: string, files: Record<string, string>): void {
	for (const [relativePath, contents] of Object.entries(files)) {
		const filePath = path.join(directory, relativePath);
		mkdirSync(path.dirname(filePath), { recursive: true });
		writeFileSync(filePath, contents);
	}
}

function writeWorkspace({
	files,
	packages,
	root,
}: {
	files: Record<string, string>;
	packages: Array<WorkspacePackage>;
	root: string;
}): void {
	writeFiles(root, { ...files, "pnpm-workspace.yaml": "packages:\n  - packages/*\n" });
	for (const { name, config = {}, files: packageFiles, tree } of packages) {
		writeFiles(path.join(root, "packages", name), {
			...packageFiles,
			"jest.config.ts": `export default ${JSON.stringify({ rojoProject: "test.project.json", test: {}, ...config })};\n`,
			"package.json": JSON.stringify({
				name,
				private: true,
				type: "module",
				version: "0.0.0",
			}),
			"test.project.json": JSON.stringify({
				name: `${name}-test`,
				tree: { $className: "DataModel", ...tree },
			}),
		});
	}
}
