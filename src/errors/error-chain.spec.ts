import { ApiError, PermissionError } from "@bedrock-rbx/ocale";

import { describe, it } from "vitest";

import { formatMissingScopes, walkErrorChain } from "./error-chain.ts";

describe("error-chain", () => {
	describe(formatMissingScopes, () => {
		it("should list a single scope in the singular", ({ expect }) => {
			expect.assertions(1);

			expect(formatMissingScopes(["universe-places:write"])).toBe(
				"API key missing scope universe-places:write. Add via Creator Dashboard.",
			);
		});

		it("should list multiple scopes in the plural", ({ expect }) => {
			expect.assertions(1);

			expect(formatMissingScopes(["a", "b"])).toBe(
				"API key missing scopes a, b. Add via Creator Dashboard.",
			);
		});

		it("should fall back to a scope-less hint when no scopes are carried", ({ expect }) => {
			expect.assertions(1);

			expect(formatMissingScopes([])).toBe(
				"API key has insufficient scopes. Add via Creator Dashboard.",
			);
		});
	});

	describe(walkErrorChain, () => {
		it("should return a single entry with name and message for a bare Error", ({ expect }) => {
			expect.assertions(2);

			const entries = walkErrorChain(new Error("something broke"));

			expect(entries).toHaveLength(1);
			expect(entries[0]).toMatchObject({ name: "Error", message: "something broke" });
		});

		it("should return an empty array when given a non-Error input", ({ expect }) => {
			expect.assertions(1);

			expect(walkErrorChain(undefined)).toStrictEqual([]);
		});

		it("should treat null code/errno/syscall as absent on the entry", ({ expect }) => {
			expect.assertions(3);

			const cause = Object.assign(new Error("nulls everywhere"), {
				code: null,
				errno: null,
				syscall: null,
			});

			const [entry] = walkErrorChain(cause);

			expect(entry!.code).toBeUndefined();
			expect(entry!.errno).toBeUndefined();
			expect(entry!.syscall).toBeUndefined();
		});

		it("should walk Error.cause and emit entries in nest order", ({ expect }) => {
			expect.assertions(3);

			const inner = new Error("inner failure");
			const outer = new Error("outer wrapper", { cause: inner });

			const entries = walkErrorChain(outer);

			expect(entries).toHaveLength(2);
			expect(entries[0]).toMatchObject({ name: "Error", message: "outer wrapper" });
			expect(entries[1]).toMatchObject({ name: "Error", message: "inner failure" });
		});

		it("should capture node-style code, errno, and syscall on each entry", ({ expect }) => {
			expect.assertions(1);

			const cause = Object.assign(new Error("connect ECONNRESET 1.2.3.4:443"), {
				code: "ECONNRESET",
				errno: -54,
				syscall: "connect",
			});

			const [entry] = walkErrorChain(cause);

			expect(entry).toMatchObject({
				name: "Error",
				code: "ECONNRESET",
				errno: "-54",
				message: "connect ECONNRESET 1.2.3.4:443",
				syscall: "connect",
			});
		});

		it("should cap output at five entries when the cause chain runs deeper", ({ expect }) => {
			expect.assertions(3);

			let chain = new Error("level 0");
			for (let level = 1; level <= 6; level += 1) {
				chain = new Error(`level ${level.toString()}`, { cause: chain });
			}

			const entries = walkErrorChain(chain);

			expect(entries).toHaveLength(5);
			expect(entries[0]).toMatchObject({ message: "level 6" });
			expect(entries[4]).toMatchObject({ message: "level 2" });
		});

		it("should capture the failing request and status from an ApiError link", ({ expect }) => {
			expect.assertions(1);

			const cause = new ApiError("HTTP 500: Internal", {
				method: "GET",
				statusCode: 500,
				url: "https://apis.roblox.com/cloud/v2/universes/1/places/2",
			});

			const [entry] = walkErrorChain(cause);

			expect(entry).toMatchObject({
				method: "GET",
				statusCode: 500,
				url: "https://apis.roblox.com/cloud/v2/universes/1/places/2",
			});
		});

		it("should carry a string details body through verbatim", ({ expect }) => {
			expect.assertions(1);

			const cause = new ApiError("Failed to parse response body", {
				details: '{"path":"universes/1/luau-execution-session-tasks/abc","sta',
				statusCode: 200,
			});

			const [entry] = walkErrorChain(cause);

			expect(entry!.details).toBe(
				'{"path":"universes/1/luau-execution-session-tasks/abc","sta',
			);
		});

		it("should encode a structured details body as JSON", ({ expect }) => {
			expect.assertions(1);

			const cause = new ApiError("HTTP 400: Bad Request", {
				details: { code: "INVALID_ARGUMENT", message: "place is too large" },
				statusCode: 400,
			});

			const [entry] = walkErrorChain(cause);

			expect(entry!.details).toBe(
				'{"code":"INVALID_ARGUMENT","message":"place is too large"}',
			);
		});

		it("should leave details undefined for a plain Error", ({ expect }) => {
			expect.assertions(1);

			const [entry] = walkErrorChain(new Error("plain"));

			expect(entry!.details).toBeUndefined();
		});

		it("should capture requiredScopes from a PermissionError link", ({ expect }) => {
			expect.assertions(1);

			const cause = new PermissionError("insufficient scopes", {
				operationKey: "places.publishVersion",
				requiredScopes: ["universe-places:write"],
				statusCode: 401,
			});

			const [entry] = walkErrorChain(cause);

			expect(entry!.requiredScopes).toStrictEqual(["universe-places:write"]);
		});

		it("should leave requiredScopes undefined for a plain Error", ({ expect }) => {
			expect.assertions(1);

			const [entry] = walkErrorChain(new Error("plain"));

			expect(entry!.requiredScopes).toBeUndefined();
		});

		it("should terminate at the first non-Error link mid-chain", ({ expect }) => {
			expect.assertions(1);

			const middle = new Error("middle", { cause: "raw-string-cause" });
			const outer = new Error("outer", { cause: middle });

			const entries = walkErrorChain(outer);

			expect(entries.map((entry) => entry.message)).toStrictEqual(["outer", "middle"]);
		});
	});
});
