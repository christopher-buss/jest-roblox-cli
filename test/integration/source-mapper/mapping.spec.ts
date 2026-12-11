import { loadFixtures } from "@isentinel/dev-vitest-utils/integration";

import path from "node:path";
import { describe, it } from "vitest";

import {
	createMemoryTsconfigReader,
	loadRbxtsFixture,
} from "#test/helpers/integration/memory-fixtures.ts";
import { buildProjectSourceMapperAsync } from "#test/helpers/integration/project-source-mapper.ts";

const RBXTS_FIXTURE = path.resolve(__dirname, "../../e2e/fixtures/rbxts-project");
const LUAU_FIXTURE = path.resolve(__dirname, "../../e2e/fixtures/luau-project");

describe("source mapping", () => {
	describe("roblox-ts project", () => {
		it("should map luau line to typescript source", async ({ expect }) => {
			expect.assertions(3);

			const { fileSystem } = loadRbxtsFixture(RBXTS_FIXTURE);
			const mapper = await buildProjectSourceMapperAsync({
				fileSystem,
				rootDirectory: RBXTS_FIXTURE,
			});

			const message = 'Error\n[string "ReplicatedStorage.shared.example"]:3';
			const result = mapper.mapFailureWithLocations(message);

			expect(result.locations).toHaveLength(1);
			expect(result.locations[0]!.tsLine).toBe(2);
			expect(result.locations[0]!.tsPath).toContain("example.ts");
		});

		it("should map spec file luau line to typescript source", async ({ expect }) => {
			expect.assertions(3);

			const { fileSystem } = loadRbxtsFixture(RBXTS_FIXTURE);
			const mapper = await buildProjectSourceMapperAsync({
				fileSystem,
				rootDirectory: RBXTS_FIXTURE,
			});

			const message = 'Error\n[string "ReplicatedStorage.shared.example.spec"]:6';
			const result = mapper.mapFailureWithLocations(message);

			expect(result.locations).toHaveLength(1);
			expect(result.locations[0]!.tsLine).toBe(3);
			expect(result.locations[0]!.tsPath).toContain("example.spec.ts");
		});

		it("should resolve test file path from DataModel path", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = loadRbxtsFixture(RBXTS_FIXTURE);
			const mapper = await buildProjectSourceMapperAsync({
				fileSystem,
				rootDirectory: RBXTS_FIXTURE,
			});

			const resolved = mapper.resolveTestFilePath("/ReplicatedStorage/shared/example.spec");

			expect(resolved).toBeDefined();
		});
	});

	describe("luau project", () => {
		it("should pass through luau paths without source mapping", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = loadFixtures(LUAU_FIXTURE);
			const mapper = await buildProjectSourceMapperAsync({
				fileSystem,
				rootDirectory: LUAU_FIXTURE,
				tsconfigReader: createMemoryTsconfigReader(fileSystem),
			});

			const message = 'Error\n[string "ReplicatedStorage.src.example.spec"]:5';
			const result = mapper.mapFailureWithLocations(message);

			expect(result.locations).toHaveLength(1);
			expect(result.locations[0]!.tsPath).toBeUndefined();
		});
	});
});
