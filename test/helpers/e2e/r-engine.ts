import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";

import { createFixtureSandbox } from "#test/helpers/e2e/helpers.ts";
import { writeRbxtsJsProject } from "#test/helpers/e2e/rbxts-js-project.ts";

const LIVE_FIXTURE_PATH = path.resolve(import.meta.dirname, "../../e2e/fixtures/live-place");

export const CONFIG = "jest.r-engine.config.ts";

export function createSandbox(timeout: number): string {
	const sandbox = createFixtureSandbox(LIVE_FIXTURE_PATH);
	writeRbxtsJsProject(sandbox);
	const configPath = path.join(sandbox, CONFIG);
	const source = readFileSync(configPath, "utf-8");
	writeFileSync(
		configPath,
		source.replace('backend: "r-engine",', () => {
			return `backend: "r-engine",\n\trEnginePath: ${JSON.stringify(resolveRenginePath(timeout))},`;
		}),
	);
	return sandbox;
}

export function includeAllRengineSpecs(cwd: string): string {
	const configPath = path.join(cwd, CONFIG);
	const config = readFileSync(configPath, "utf8");
	writeFileSync(
		configPath,
		config.replace('"src/r-engine/gap.spec.ts"', '"src/r-engine/*.spec.ts"'),
	);
	const fixture = readFileSync(path.join(cwd, "out/r-engine/gap.spec.luau"), "utf8");
	return fixture.slice(0, fixture.indexOf('describe("r-engine gap"'));
}

function resolveRenginePath(timeout: number): string {
	return execFileSync("mise", ["which", "r-engine"], {
		cwd: path.resolve(import.meta.dirname, "../../.."),
		encoding: "utf-8",
		timeout,
		windowsHide: true,
	}).trim();
}
