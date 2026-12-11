import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";

const SOURCE_ENTRY = path.resolve(__dirname, "../../../../src/index.ts");

const LOAD_THROUGH_C12 = `
const { loadConfig } = await import("c12");
await loadConfig({
	configFile: process.argv[1],
	dotenv: false,
	globalRc: false,
	packageJson: false,
	rcFile: false,
});
`;

describe("package source entry", () => {
	it("should load through c12, as a config file imports it", ({ expect, task }) => {
		expect.assertions(1);

		expect(() => {
			execFileSync(
				process.execPath,
				["--input-type=module", "--eval", LOAD_THROUGH_C12, SOURCE_ENTRY],
				{
					cwd: path.dirname(SOURCE_ENTRY),
					stdio: "pipe",
					timeout: task.timeout,
					windowsHide: true,
				},
			);
		}).not.toThrow();
	});
});
