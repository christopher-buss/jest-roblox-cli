import path from "node:path";
import { describe, it } from "vitest";

import {
	createFixtureSandbox,
	createRbxtsFixtureSandbox,
} from "#test/helpers/integration/helpers.ts";
import { buildProjectSourceMapperAsync } from "#test/helpers/integration/project-source-mapper.ts";

const RBXTS_FIXTURE = path.resolve(__dirname, "../../e2e/fixtures/rbxts-project");
const LUAU_FIXTURE = path.resolve(__dirname, "../../e2e/fixtures/luau-project");

describe("source mapping", { timeout: 30_000 }, () => {
	describe("roblox-ts project", () => {
		it("should map luau line to typescript source", async ({ expect }) => {
			expect.assertions(3);

			const fixtureRoot = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
			const mapper = await buildProjectSourceMapperAsync(fixtureRoot);

			const message = 'Error\n[string "ReplicatedStorage.shared.example"]:3';
			const result = mapper.mapFailureWithLocations(message);

			expect(result.locations).toHaveLength(1);
			expect(result.locations[0]!.tsLine).toBe(2);
			expect(result.locations[0]!.tsPath).toContain("example.ts");
		});

		it("should map spec file luau line to typescript source", async ({ expect }) => {
			expect.assertions(3);

			const fixtureRoot = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
			const mapper = await buildProjectSourceMapperAsync(fixtureRoot);

			const message = 'Error\n[string "ReplicatedStorage.shared.example.spec"]:6';
			const result = mapper.mapFailureWithLocations(message);

			expect(result.locations).toHaveLength(1);
			expect(result.locations[0]!.tsLine).toBe(3);
			expect(result.locations[0]!.tsPath).toContain("example.spec.ts");
		});

		it("should resolve test file path from DataModel path", async ({ expect }) => {
			expect.assertions(1);

			const fixtureRoot = createRbxtsFixtureSandbox(RBXTS_FIXTURE);
			const mapper = await buildProjectSourceMapperAsync(fixtureRoot);

			const resolved = mapper.resolveTestFilePath("/ReplicatedStorage/shared/example.spec");

			expect(resolved).toBeDefined();
		});
	});

	describe("luau project", () => {
		it("should pass through luau paths without source mapping", async ({ expect }) => {
			expect.assertions(2);

			const mapper = await buildProjectSourceMapperAsync(createFixtureSandbox(LUAU_FIXTURE));

			const message = 'Error\n[string "ReplicatedStorage.src.example.spec"]:5';
			const result = mapper.mapFailureWithLocations(message);

			expect(result.locations).toHaveLength(1);
			expect(result.locations[0]!.tsPath).toBeUndefined();
		});
	});
});
