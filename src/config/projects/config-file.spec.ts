// cspell:words includ

import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import * as path from "node:path";
import { describe, it } from "vitest";

import { createLuteChildProcess } from "#test/helpers/unit/lute-child-process.ts";
import { createProjectSeams } from "#test/helpers/unit/spec-project-seams.ts";
import type { ProjectConfigInput } from "./config-file.ts";
import { loadProjectConfigFile } from "./config-file.ts";

function seedLuauProjectConfig({
	directoryOrFile,
	source,
}: {
	readonly directoryOrFile: string;
	readonly source: string;
}): ProjectConfigInput {
	const { fileSystem } = createMemoryFileSystem({
		[path.resolve("/project", directoryOrFile, "jest.config.luau")]: source,
	});

	return { fileSystem };
}

async function loadSharedTestMatchConfigAsync(
	filePath: string,
): ReturnType<typeof loadProjectConfigFile> {
	const { importScript, seams } = createProjectSeams();
	importScript.mockResolvedValueOnce({
		displayName: "shared",
		testMatch: ["**/__tests__/**/*.test"],
	});

	return loadProjectConfigFile({ cwd: "/project", filePath, input: seams });
}

describe(loadProjectConfigFile, () => {
	it("should load and return a project config file", async ({ expect }) => {
		expect.assertions(3);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "client",
			include: ["src/client/**/*.spec.ts"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "./client.config.ts",
			input: seams,
		});

		expect(result.displayName).toBe("client");
		expect(result.include).toStrictEqual(["src/client/**/*.spec.ts"]);
		expect(importScript).toHaveBeenCalledExactlyOnceWith(
			path.resolve("/project", "client.config.ts"),
		);
	});

	it("should unwrap project configs exported with defineProject shape", async ({ expect }) => {
		expect.assertions(2);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			test: {
				displayName: "client",
				include: ["src/client/**/*.spec.ts"],
			},
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "./client.config.ts",
			input: seams,
		});

		expect(result.displayName).toBe("client");
		expect(result.include).toStrictEqual(["src/client/**/*.spec.ts"]);
	});

	it("should throw when config file not found", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockRejectedValueOnce(new Error("File not found"));

		await expect(
			loadProjectConfigFile({
				cwd: "/project",
				filePath: "./missing.config.ts",
				input: seams,
			}),
		).rejects.toThrow("Failed to load project config file ./missing.config.ts: File not found");
	});

	it("should stringify non-Error thrown values", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockRejectedValueOnce("raw string rejection");

		await expect(
			loadProjectConfigFile({ cwd: "/project", filePath: "./bad.config.ts", input: seams }),
		).rejects.toThrow(
			"Failed to load project config file ./bad.config.ts: raw string rejection",
		);
	});

	it("should preserve original error message for non-ENOENT errors", async ({ expect }) => {
		expect.assertions(3);

		const { importScript, seams } = createProjectSeams();
		const cause = new Error("Syntax error in config");
		importScript.mockRejectedValueOnce(cause);

		const promise = loadProjectConfigFile({
			cwd: "/project",
			filePath: "./broken.config.ts",
			input: seams,
		});

		await expect(promise).rejects.toThrow(
			"Failed to load project config file ./broken.config.ts: Syntax error in config",
		);
		await expect(promise).rejects.toHaveProperty("cause", cause);
		expect(importScript).toHaveBeenCalledExactlyOnceWith(
			path.resolve("/project", "broken.config.ts"),
		);
	});

	it("should extract displayName from object-style displayName", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: { name: "client", color: "cyan" },
			include: ["src/client/**/*.spec.ts"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "./client.config.ts",
			input: seams,
		});

		expect(result.displayName).toStrictEqual({ name: "client", color: "cyan" });
	});

	it("should throw when config has no displayName", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "",
			include: ["src/**/*.spec.ts"],
		});

		await expect(
			loadProjectConfigFile({
				cwd: "/project",
				filePath: "./no-name.config.ts",
				input: seams,
			}),
		).rejects.toThrow('Project config file "./no-name.config.ts" must have a displayName');
	});

	it("should throw when config omits displayName entirely", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({ include: ["src/**/*.spec.ts"] });

		await expect(
			loadProjectConfigFile({
				cwd: "/project",
				filePath: "./no-name.config.ts",
				input: seams,
			}),
		).rejects.toThrow(/Invalid project config file "\.\/no-name\.config\.ts"/);
	});

	it("should reject an unknown key in a project config file", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({ displayName: "client", includ: ["src/**/*.spec.ts"] });

		await expect(
			loadProjectConfigFile({ cwd: "/project", filePath: "./typo.config.ts", input: seams }),
		).rejects.toThrow(
			/Failed to load project config file \.\/typo\.config\.ts: Invalid config in .*includ/,
		);
	});

	it("should derive include from testMatch when include is missing", async ({ expect }) => {
		expect.assertions(1);

		const result = await loadSharedTestMatchConfigAsync("./shared/jest.config.ts");

		expect(result.include).toStrictEqual([
			"shared/**/__tests__/**/*.test.ts",
			"shared/**/__tests__/**/*.test.tsx",
		]);
	});

	it("should leave include undefined when neither include nor testMatch is set", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "minimal",
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "./minimal.config.ts",
			input: seams,
		});

		expect(result).not.toHaveProperty("include");
	});

	it("should derive outDir from config path for roblox-ts projects", async ({ expect }) => {
		expect.assertions(1);

		const result = await loadSharedTestMatchConfigAsync("src/shared/jest.config.ts");

		expect(result.outDir).toBe("out/shared");
	});

	it("should not derive outDir when tsconfig has no rootDir/outDir", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, resolveTsconfigDirectories, seams } = createProjectSeams();
		resolveTsconfigDirectories.mockReturnValueOnce({
			outDir: undefined,
			rootDir: undefined,
		});
		importScript.mockResolvedValueOnce({
			displayName: "luau-only",
			testMatch: ["**/*.spec"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "src/shared/jest.config.ts",
			input: seams,
		});

		expect(result.outDir).toBeUndefined();
	});

	it.for([
		{ outDir: "out", rootDir: undefined },
		{ outDir: undefined, rootDir: "src" },
	])(
		"should not derive outDir when only one tsconfig directory is available",
		async (directories, { expect }) => {
			expect.assertions(1);

			const { importScript, resolveTsconfigDirectories, seams } = createProjectSeams();
			resolveTsconfigDirectories.mockReturnValueOnce(directories);
			importScript.mockResolvedValueOnce({
				displayName: "partial",
				testMatch: ["**/*.spec"],
			});

			const result = await loadProjectConfigFile({
				cwd: "/project",
				filePath: "src/shared/jest.config.ts",
				input: seams,
			});

			expect(result).not.toHaveProperty("outDir");
		},
	);

	it("should not infer a missing rootDir from a literal undefined directory", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { importScript, resolveTsconfigDirectories, seams } = createProjectSeams();
		resolveTsconfigDirectories.mockReturnValueOnce({ outDir: "out", rootDir: undefined });
		importScript.mockResolvedValueOnce({ displayName: "partial", testMatch: ["**/*.spec"] });

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "undefined/shared/jest.config.ts",
			input: seams,
		});

		expect(result).not.toHaveProperty("outDir");
	});

	it("should preserve an explicit outDir when tsconfig directories are available", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "custom",
			outDir: "custom-output",
			testMatch: ["**/*.spec"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "src/shared/jest.config.ts",
			input: seams,
		});

		expect(result.outDir).toBe("custom-output");
	});

	it("should not derive outDir when config path is not under src/", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "lib",
			testMatch: ["**/*.spec"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "packages/lib/jest.config.ts",
			input: seams,
		});

		expect(result.outDir).toBeUndefined();
	});

	it("should keep testMatch patterns that already have source extensions", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "mixed",
			testMatch: ["**/*.spec.ts", "**/*.test"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "./shared/mixed.config.ts",
			input: seams,
		});

		expect(result.include).toStrictEqual([
			"shared/**/*.spec.ts",
			"shared/**/*.test.ts",
			"shared/**/*.test.tsx",
		]);
	});

	it("should keep Lua and Luau testMatch extensions without adding TypeScript variants", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "luau",
			testMatch: ["**/*.spec.lua", "**/*.test.luau"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "./shared/luau.config.ts",
			input: seams,
		});

		expect(result.include).toStrictEqual(["shared/**/*.spec.lua", "shared/**/*.test.luau"]);
	});

	it("should only recognize source extensions at the end of a testMatch pattern", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "suffix",
			testMatch: ["**/*.spec.ts.fixture"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "./shared/suffix.config.ts",
			input: seams,
		});

		expect(result.include).toStrictEqual([
			"shared/**/*.spec.ts.fixture.ts",
			"shared/**/*.spec.ts.fixture.tsx",
		]);
	});

	it("should not override include when already provided", async ({ expect }) => {
		expect.assertions(1);

		const { importScript, seams } = createProjectSeams();
		importScript.mockResolvedValueOnce({
			displayName: "client",
			include: ["src/client/**/*.spec.ts"],
			testMatch: ["**/*.spec"],
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "./client.config.ts",
			input: seams,
		});

		expect(result.include).toStrictEqual(["src/client/**/*.spec.ts"]);
	});

	it("should run a Luau config that holds code through the given child process", async ({
		expect,
	}) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({
			directoryOrFile: "packages/shared",
			source: 'return { displayName = "shared" .. "-luau" }',
		});

		await expect(
			loadProjectConfigFile({
				cwd: "/project",
				filePath: "packages/shared",
				input: { ...input, childProcess: createLuteChildProcess({ version: "9.9.9" }) },
			}),
		).rejects.toThrow('--version" printed "9.9.9"');
	});

	it("should load Luau config when jest.config.luau exists", async ({ expect }) => {
		expect.assertions(2);

		const input = seedLuauProjectConfig({
			directoryOrFile: "packages/shared",
			source: 'return { displayName = "shared-luau", testMatch = { "**/*.spec" } }',
		});

		const result = await loadProjectConfigFile({
			cwd: "/project",
			filePath: "packages/shared",
			input,
		});

		expect(result.displayName).toBe("shared-luau");
		expect(result.include).toContain("packages/shared/**/*.spec.luau");
	});

	it.for([null, ["client"], { testTimeout: 1 }])(
		"should refuse a test key set to %j",
		async (test, { expect }) => {
			expect.assertions(1);

			const { importScript, seams } = createProjectSeams();
			importScript.mockResolvedValueOnce({ displayName: "client", test });

			await expect(
				loadProjectConfigFile({
					cwd: "/project",
					filePath: "./client.config.ts",
					input: seams,
				}),
			).rejects.toThrow(/Invalid config in .*test must be removed/);
		},
	);

	it("should name a project folder that holds no jest config", async ({ expect }) => {
		expect.assertions(1);

		await expect(
			loadProjectConfigFile({
				cwd: "/project",
				filePath: "empty",
				input: { fileSystem: createMemoryFileSystem().fileSystem },
			}),
		).rejects.toThrowWithMessage(
			Error,
			`Failed to load project config file empty: no jest.config file in ${path.resolve("/project", "empty")}`,
		);
	});

	it("should throw when Luau config has empty displayName", async ({ expect }) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({
			directoryOrFile: "lib",
			source: 'return { displayName = "" }',
		});

		await expect(
			loadProjectConfigFile({ cwd: "/project", filePath: "lib", input }),
		).rejects.toThrowWithMessage(Error, /Project config file "lib" must have a displayName/);
	});

	it("should throw when Luau config has no displayName", async ({ expect }) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({ directoryOrFile: "lib", source: "return {}" });

		await expect(
			loadProjectConfigFile({ cwd: "/project", filePath: "lib", input }),
		).rejects.toThrowWithMessage(
			Error,
			/Invalid project config file "lib": displayName must be/,
		);
	});

	it("should derive default include pattern when Luau config has no testMatch", async ({
		expect,
	}) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({
			directoryOrFile: "shared",
			source: 'return { displayName = "shared" }',
		});

		const result = await loadProjectConfigFile({ cwd: "/project", filePath: "shared", input });

		expect(result.include).toStrictEqual(["shared/**/*.spec.luau"]);
	});

	it("should set testMatch on config when Luau config provides testMatch", async ({ expect }) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({
			directoryOrFile: "shared",
			source: 'return { displayName = "shared", testMatch = { "**/*.spec", "**/*.test" } }',
		});

		const result = await loadProjectConfigFile({ cwd: "/project", filePath: "shared", input });

		expect(result.testMatch).toStrictEqual(["**/*.spec", "**/*.test"]);
	});

	it("should copy boolean optional fields from Luau config", async ({ expect }) => {
		expect.assertions(2);

		const input = seedLuauProjectConfig({
			directoryOrFile: "shared",
			source: 'return { clearMocks = true, displayName = "shared", resetMocks = false }',
		});

		const result = await loadProjectConfigFile({ cwd: "/project", filePath: "shared", input });

		expect(result.clearMocks).toBeTrue();
		expect(result.resetMocks).toBeFalse();
	});

	it("should copy number optional fields from Luau config", async ({ expect }) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({
			directoryOrFile: "shared",
			source: 'return { displayName = "shared", testTimeout = 5000 }',
		});

		const result = await loadProjectConfigFile({ cwd: "/project", filePath: "shared", input });

		expect(result.testTimeout).toBe(5000);
	});

	it("should copy string optional fields from Luau config", async ({ expect }) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({
			directoryOrFile: "shared",
			source: 'return { displayName = "shared", testEnvironment = "jest-environment-jsdom" }',
		});

		const result = await loadProjectConfigFile({ cwd: "/project", filePath: "shared", input });

		expect(result.testEnvironment).toBe("jest-environment-jsdom");
	});

	it("should copy string array optional fields from Luau config", async ({ expect }) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({
			directoryOrFile: "shared",
			source: 'return { displayName = "shared", setupFiles = { "setup.luau" } }',
		});

		const result = await loadProjectConfigFile({ cwd: "/project", filePath: "shared", input });

		expect(result.setupFiles).toStrictEqual(["setup.luau"]);
	});

	it("should reject fields with wrong types in Luau config", async ({ expect }) => {
		expect.assertions(1);

		const input = seedLuauProjectConfig({
			directoryOrFile: "shared",
			source: [
				'return { clearMocks = "yes", displayName = "shared",',
				'setupFiles = "not-an-array", testTimeout = "fast" }',
			].join(" "),
		});

		await expect(
			loadProjectConfigFile({ cwd: "/project", filePath: "shared", input }),
		).rejects.toThrow(
			/clearMocks must be boolean.*setupFiles must be an array.*testTimeout must be a number/s,
		);
	});
});
