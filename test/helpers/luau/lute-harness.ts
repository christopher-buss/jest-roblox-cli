import { createTemporaryDirectory } from "@isentinel/dev-vitest-utils/integration";
import { spawnLute } from "@isentinel/luau-ast";

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { inlineModule, LUAU_DIRECTORY } from "#test/helpers/workspace/luau-source.ts";

const HARNESS_DIRECTORY = path.join(import.meta.dirname, "../../luau");
const WELD_BIN = fileURLToPath(
	new URL("bin/weld.js", import.meta.resolve("@isentinel/weld/package.json")),
);
const STUB_KEY_PATTERN = /(?:\[|==\s*)"(\.\.?\/[^"]+)"/g;

export function readHarness(name: string): string {
	return fs.readFileSync(path.join(HARNESS_DIRECTORY, `${name}.harness.luau`), "utf-8");
}

export function stubbedModules(harness: string): ReadonlySet<string> {
	return new Set(
		Array.from(harness.matchAll(STUB_KEY_PATTERN), ([, request = ""]) => {
			return path.posix.basename(request);
		}),
	);
}

export function fillPlaceholders(
	harness: string,
	placeholders: Readonly<Record<string, string>>,
): string {
	let result = harness;
	for (const [placeholder, source] of Object.entries(placeholders)) {
		result = result.replace(placeholder, () => inlineModule(source));
	}

	return result;
}

export function bundleHarness(script: string, timeout: number): string {
	const luauRoot = createTemporaryDirectory("bundle-harness-", {
		"harness.luau": script,
		"weld.config.json": JSON.stringify({
			entry: "harness.luau",
			luauRoot: ".",
			output: "harness.bundled.luau",
			requireMode: "path",
		}),
	});
	fs.cpSync(LUAU_DIRECTORY, luauRoot, { recursive: true });
	execFileSync(process.execPath, ["--conditions=source", WELD_BIN], {
		cwd: luauRoot,
		stdio: "pipe",
		timeout,
		windowsHide: true,
	});

	return fs.readFileSync(path.join(luauRoot, "harness.bundled.luau"), "utf-8");
}

export function spawnHarness(prefix: string, script: string): string {
	const directory = createTemporaryDirectory(prefix, { "harness.luau": script });

	return spawnLute({ args: [], scriptPath: path.join(directory, "harness.luau") });
}
