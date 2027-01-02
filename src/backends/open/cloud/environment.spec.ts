import path from "node:path";
import { describe, it, vi } from "vitest";

import { GAME_OUTPUT_FLUSH_PREFIX } from "../../../protocol/game-output.ts";
import { resolveOpenCloudBaseUrl, resolveRunnerOptions } from "./environment.ts";

describe("environment", () => {
	describe(resolveOpenCloudBaseUrl, () => {
		it("should return undefined when the env var is unset", ({ expect }) => {
			expect.assertions(1);

			expect(resolveOpenCloudBaseUrl()).toBeUndefined();
		});

		it.for([
			["", undefined],
			[" ".repeat(3), undefined],
			["///", ""],
			["https://apis.example.test", "https://apis.example.test"],
			["  https://apis.example.test/path///  ", "https://apis.example.test/path"],
		] as const)("should normalize %j to %j", ([raw, expected], { expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_OPEN_CLOUD_BASE_URL", raw);

			expect(resolveOpenCloudBaseUrl()).toBe(expected);
		});
	});

	describe("the retry override", () => {
		it("should return undefined when the env var is unset", ({ expect }) => {
			expect.assertions(1);

			expect(resolveRunnerOptions().maxRetries).toBeUndefined();
		});

		it("should return undefined for an empty/whitespace value", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_OCALE_MAX_RETRIES", " ".repeat(3));

			expect(resolveRunnerOptions().maxRetries).toBeUndefined();
		});

		it("should parse a valid non-negative integer", ({ expect }) => {
			expect.assertions(2);

			vi.stubEnv("JEST_ROBLOX_OCALE_MAX_RETRIES", "8");

			expect(resolveRunnerOptions().maxRetries).toBe(8);

			vi.stubEnv("JEST_ROBLOX_OCALE_MAX_RETRIES", "0");

			expect(resolveRunnerOptions().maxRetries).toBe(0);
		});

		it("should return undefined for a partial-numeric value (parseInt trap)", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_OCALE_MAX_RETRIES", "8abc");

			expect(resolveRunnerOptions().maxRetries).toBeUndefined();
		});

		it("should return undefined for a decimal value", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_OCALE_MAX_RETRIES", "8.5");

			expect(resolveRunnerOptions().maxRetries).toBeUndefined();
		});

		it("should return undefined for a negative value", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_OCALE_MAX_RETRIES", "-1");

			expect(resolveRunnerOptions().maxRetries).toBeUndefined();
		});
	});

	describe(resolveRunnerOptions, () => {
		it("should carry the base URL, retry and quota state overrides", ({ expect }) => {
			expect.assertions(2);

			vi.stubEnv("JEST_ROBLOX_OPEN_CLOUD_BASE_URL", "https://apis.example.test/");
			vi.stubEnv("JEST_ROBLOX_OCALE_MAX_RETRIES", "8");

			vi.stubEnv("JEST_ROBLOX_QUOTA_STATE_DIR", "/state/quota");
			const { omitLogMessage, quotaLockout, ...options } = resolveRunnerOptions();

			expect(options).toStrictEqual({ baseUrl: "https://apis.example.test", maxRetries: 8 });
			expect(quotaLockout!.directory).toBe(path.resolve("/state/quota"));
		});

		it("should omit the drain marker from task failure logs", ({ expect }) => {
			expect.assertions(2);

			const { omitLogMessage } = resolveRunnerOptions();

			expect(omitLogMessage!(`${GAME_OUTPUT_FLUSH_PREFIX}unique`)).toBe(true);
			expect(omitLogMessage!("cleanup warning")).toBe(false);
		});
	});

	describe("the quota state folder", () => {
		it("should keep quota refusals in a jest-roblox folder under the OS temp folder", ({
			expect,
		}) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_QUOTA_STATE_DIR", "");

			expect(
				resolveRunnerOptions().quotaLockout!.directory.endsWith(
					path.join("jest-roblox", "quota"),
				),
			).toBeTrue();
		});

		it("should treat a blank JEST_ROBLOX_QUOTA_STATE_DIR as unset", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_QUOTA_STATE_DIR", " ".repeat(3));

			expect(
				resolveRunnerOptions().quotaLockout!.directory.endsWith(
					path.join("jest-roblox", "quota"),
				),
			).toBeTrue();
		});

		it("should use the folder JEST_ROBLOX_QUOTA_STATE_DIR names", ({ expect }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_QUOTA_STATE_DIR", "/state/quota");

			expect(resolveRunnerOptions().quotaLockout!.directory).toBe(
				path.resolve("/state/quota"),
			);
		});
	});
});
