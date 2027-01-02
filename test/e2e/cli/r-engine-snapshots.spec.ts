import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { describe, it } from "vitest";

import { runCliAsync } from "#test/helpers/e2e/helpers.ts";
import { CONFIG, createSandbox } from "#test/helpers/e2e/r-engine.ts";

const CI_CONFIG = "jest.r-engine-ci.config.ts";

describe("r-engine backend snapshots", () => {
	it("should match a stored snapshot, reject a new snapshot in CI, and write snapshots with -u", async ({
		expect,
		task,
	}) => {
		expect.assertions(14);

		const cwd = createSandbox(task.timeout);
		const args = ["--backend", "r-engine", "--project", "live-place-snapshots", "--isolate"];
		const options = { cwd, timeoutMs: task.timeout };
		const sourceSnapshots = path.join(cwd, "src/r-engine/snapshots/__snapshots__");
		const outputSnapshots = path.join(cwd, "out/r-engine/snapshots/__snapshots__");
		const sourceExisting = path.join(sourceSnapshots, "existing.spec.snap.luau");
		const outputExisting = path.join(outputSnapshots, "existing.spec.snap.luau");
		const sourceNew = path.join(sourceSnapshots, "new.spec.snap.luau");
		const outputNew = path.join(outputSnapshots, "new.spec.snap.luau");
		const original = readFileSync(sourceExisting, "utf8");

		const initial = await runCliAsync(
			[...args, "--config", CONFIG, "-t", "matches its stored snapshot"],
			options,
		);

		expect(initial.exitCode, initial.stderr + initial.stdout).toBe(0);
		expect(initial.stdout).toMatch(/Snapshots[^\n]*1 passed/);
		expect(readFileSync(outputExisting, "utf8")).toBe(original);

		const ci = await runCliAsync(
			[...args, "--config", CI_CONFIG, "--formatters", "json"],
			options,
		);
		const ciOutput = ci.stderr + ci.stdout;

		expect(ci.exitCode, ciOutput).toBe(1);
		expect(ciOutput).toContain("New snapshot was not written");
		expect(existsSync(sourceNew)).toBe(false);
		expect(existsSync(outputNew)).toBe(false);

		writeFileSync(sourceExisting, original.replace("stored value", "old value"));
		writeFileSync(outputExisting, original.replace("stored value", "old value"));
		const updated = await runCliAsync([...args, "--config", CONFIG, "-u"], options);

		expect(updated.exitCode, updated.stderr + updated.stdout).toBe(0);
		expect(readFileSync(sourceExisting, "utf8")).toContain('"stored value"');
		expect(readFileSync(sourceExisting, "utf8")).toContain("local exports = {}");
		expect(readFileSync(outputExisting, "utf8")).toBe(readFileSync(sourceExisting, "utf8"));
		expect(readFileSync(sourceNew, "utf8")).toContain('"new value"');
		expect(readFileSync(outputNew, "utf8")).toBe(readFileSync(sourceNew, "utf8"));

		expect(existsSync(path.join(cwd, ".jest-roblox/r-engine-host-timings.json"))).toBe(true);
	});
});
