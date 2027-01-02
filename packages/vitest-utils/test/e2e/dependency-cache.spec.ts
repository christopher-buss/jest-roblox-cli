import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { describe, it } from "vitest";

import { createTemporaryDirectory } from "#src/integration.ts";

const PACKAGE_ROOT = path.join(import.meta.dirname, "../..");
const VITEST_ROOT = path.join(PACKAGE_ROOT, "node_modules/vitest");
const SHARED_CONFIG = pathToFileURL(path.join(PACKAGE_ROOT, "../../vitest.shared.ts")).href;

const FILES = {
	"package.json": '{ "type": "module" }',
	"src/value.spec.ts": [
		'import { it } from "vitest";',
		"",
		'it("loads the bundled matchers", ({ expect }) => {',
		"\texpect(true).toBeTrue();",
		"});",
		"",
	].join("\n"),
	"vitest.config.ts": [
		'import { defineConfig, mergeConfig } from "vitest/config";',
		"",
		`import { sharedConfig, unitProject } from ${JSON.stringify(SHARED_CONFIG)};`,
		"",
		"export default mergeConfig(",
		"\tsharedConfig,",
		"\tdefineConfig({ test: { projects: [unitProject] } }),",
		");",
		"",
	].join("\n"),
};

function linkModules(root: string): void {
	const modules = path.join(root, "node_modules");
	const link = path.join(modules, "@isentinel/dev-vitest-utils");
	fs.mkdirSync(path.dirname(link), { recursive: true });
	fs.symlinkSync(PACKAGE_ROOT, link, "junction");
	fs.symlinkSync(fs.realpathSync(VITEST_ROOT), path.join(modules, "vitest"), "junction");
}

function runVitest(
	cwd: string,
	{ timeout, worker }: { timeout: number; worker?: string },
): SpawnSyncReturns<string> {
	return spawnSync(process.execPath, [path.join(VITEST_ROOT, "vitest.mjs"), "run"], {
		cwd,
		encoding: "utf8",
		env: { ...process.env, STRYKER_MUTATOR_WORKER: worker },
		timeout,
		windowsHide: true,
	});
}

describe("the dependency cache of the shared Vitest config", () => {
	it("should keep the project's cache when a Stryker sandbox links its node_modules", ({
		expect,
		task: { timeout },
	}) => {
		expect.assertions(4);

		const project = createTemporaryDirectory("dependency-cache-", FILES);
		linkModules(project);
		const inProject = runVitest(project, { timeout });
		const folders = fs.globSync("node_modules/.vite/vitest/*/deps_ssr", { cwd: project });

		expect(inProject.status, inProject.stderr).toBe(0);
		expect(folders).toHaveLength(1);

		const marker = path.join(project, folders[0]!, "marker");
		fs.writeFileSync(marker, "");
		const sandbox = path.join(project, ".stryker-tmp/sandbox-a");
		for (const file of Object.keys(FILES)) {
			fs.cpSync(path.join(project, file), path.join(sandbox, file));
		}

		fs.symlinkSync(
			path.join(project, "node_modules"),
			path.join(sandbox, "node_modules"),
			"junction",
		);
		const inSandbox = runVitest(sandbox, { timeout, worker: "0" });

		expect(inSandbox.status, inSandbox.stderr).toBe(0);
		expect(fs.existsSync(marker)).toBeTrue();
	});
});
