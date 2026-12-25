import path from "node:path";
import nodeProcess from "node:process";
import { pathToFileURL } from "node:url";
import { describe, it } from "vitest";

import { runCli, runCliAsync } from "#test/helpers/e2e/helpers.ts";

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "../../..");
const RBXTS_FIXTURE = path.resolve(import.meta.dirname, "../fixtures/rbxts-project");

const REPORT_MODULES = `
	import { registerHooks } from "node:module";
	const root = ${JSON.stringify(pathToFileURL(PACKAGE_ROOT).href)};
	const entries = [];
	let typescript = 0;
	registerHooks({
		load(url, context, nextLoad) {
			typescript += /[.]ts(?:[?]|$)/.test(url) ? 1 : 0;
			const entry = /(?:dist|src)[/](?:cli|index)[.]m?[jt]s$/.exec(url)?.[0];
			if (url.startsWith(root) && entry !== undefined) entries.push(entry);
			return nextLoad(url, context);
		},
	});
	process.on("exit", () => {
		console.error("entries: " + entries.join(" ") + ", TypeScript files: " + typescript);
	});
`;

const REPORTED_RUN = {
	cwd: RBXTS_FIXTURE,
	env: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(REPORT_MODULES)}` },
};

const SOURCE_ENTRIES = "entries: src/cli.ts src/index.ts, ";
const BUILT_ENTRIES = "entries: dist/cli.mjs dist/index.mjs, TypeScript files: 1\n";
const RUN_ENTRIES =
	nodeProcess.env["NX_WORKSPACE_ROOT"] === undefined ? SOURCE_ENTRIES : BUILT_ENTRIES;

describe("built cli", () => {
	it("should load no TypeScript file but the config in an Nx run", async ({ expect }) => {
		expect.assertions(1);

		const result = await runCliAsync([], REPORTED_RUN);

		expect(result.stderr).toContain(RUN_ENTRIES);
	});

	it("should load the source through the launcher of the repo", ({ expect }) => {
		expect.assertions(1);

		const result = runCli([], REPORTED_RUN);

		expect(result.stderr).toContain(SOURCE_ENTRIES);
	});
});
