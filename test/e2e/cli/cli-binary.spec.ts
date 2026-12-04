import path from "node:path";
import { describe, it } from "vitest";

import {
	createFixtureSandbox,
	patchSandboxConfig,
	runCli,
} from "#test/helpers/integration/helpers.ts";

const LUAU_FIXTURE = path.resolve(__dirname, "../fixtures/luau-project");
const RBXTS_FIXTURE = path.resolve(__dirname, "../fixtures/rbxts-project");

describe("cli binary", () => {
	it("should print help without binary-input flags and exit 0", ({ expect }) => {
		expect.assertions(3);

		const result = runCli(["--help"]);

		expect(result.exitCode).toBe(0);
		expect(result.stdout).toContain("Usage: jest-roblox");
		expect(result.stdout).not.toContain("binary-input");
	});

	it("should print version and exit 0", ({ expect }) => {
		expect.assertions(2);

		const result = runCli(["--version"]);

		expect(result.exitCode).toBe(0);
		expect(result.stdout).toMatch(/^\d+\.\d+\.\d+/);
	});

	it("should load luau config and find test files", ({ expect }) => {
		expect.assertions(3);

		const result = runCli([], LUAU_FIXTURE);

		expect(result.exitCode).toBe(2);
		expect(result.stderr).not.toContain("No test files found");
		expect(result.stderr).toContain("Open Cloud credentials are required");
	});

	it("should load rbxts config and find test files", ({ expect }) => {
		expect.assertions(3);

		const result = runCli([], RBXTS_FIXTURE);

		expect(result.exitCode).toBe(2);
		expect(result.stderr).not.toContain("No test files found");
		expect(result.stderr).toContain("Open Cloud credentials are required");
	});

	it("should short-circuit --typecheckOnly --passWithNoTests before backend resolution", ({
		expect,
	}) => {
		expect.assertions(3);

		const result = runCli(["--typecheckOnly", "--passWithNoTests"], RBXTS_FIXTURE);

		expect(result.exitCode).toBe(0);
		expect(result.stderr).not.toContain("No test files found");
		expect(result.stderr).not.toContain("Open Cloud credentials are required");
	});

	it("should reject --parallel 0 with a clear error", ({ expect }) => {
		expect.assertions(2);

		const result = runCli(
			["--parallel", "0", "--typecheckOnly", "--passWithNoTests"],
			RBXTS_FIXTURE,
		);

		expect(result.exitCode).toBeGreaterThan(0);
		expect(result.stderr).toContain("Invalid --parallel value");
	});

	it("should reject --no-binary-input as an unknown option", ({ expect }) => {
		expect.assertions(2);

		const result = runCli(
			["--no-binary-input", "--typecheckOnly", "--passWithNoTests"],
			RBXTS_FIXTURE,
		);

		expect(result.exitCode).toBeGreaterThan(0);
		expect(result.stderr).toContain("Unknown option '--no-binary-input'");
	});

	it("should reject a binaryInput config field as unknown", ({ expect }) => {
		expect.assertions(2);

		const sandbox = createFixtureSandbox(RBXTS_FIXTURE);
		patchSandboxConfig(sandbox, "binaryInput: true,");

		const result = runCli(["--typecheckOnly", "--passWithNoTests"], sandbox);

		expect(result.exitCode).toBeGreaterThan(0);
		expect(result.stderr).toMatch(/Invalid config in .*binaryInput must be removed/s);
	});
});
