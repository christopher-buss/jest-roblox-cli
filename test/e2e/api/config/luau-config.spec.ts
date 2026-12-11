import { loadConfig, runJestRobloxAsync } from "@isentinel/jest-roblox/api";
import { fromAny } from "@total-typescript/shoehorn";

import * as fs from "node:fs";
import * as os from "node:os";
import path from "node:path";
import { describe, it, type TestContext, vi } from "vitest";

import { luteExecFile } from "#test/helpers/lute-exec-file.ts";
import packageJson from "../../../../package.json" with { type: "json" };

const ROJO_TREE = {
	$className: "DataModel",
	ReplicatedStorage: {
		$className: "ReplicatedStorage",
		B: { $path: "src/b" },
	},
};

function createTemporaryDirectory(
	prefix: string,
	onTestFinished: TestContext["onTestFinished"],
): string {
	const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
	onTestFinished(() => {
		fs.rmSync(directory, { force: true, recursive: true });
	});
	return directory;
}

function createProject(
	files: Record<string, string>,
	onTestFinished: TestContext["onTestFinished"],
): string {
	const home = createTemporaryDirectory("luau-config-home-", onTestFinished);
	vi.stubEnv("HOME", home);
	vi.stubEnv("USERPROFILE", home);
	const directory = createTemporaryDirectory("luau-config-", onTestFinished);
	for (const [relativePath, source] of Object.entries(files)) {
		const filePath = path.join(directory, relativePath);
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		fs.writeFileSync(filePath, source);
	}

	return directory;
}

describe("luau configs through loadConfig", () => {
	it("should clear a default list with an empty luau table", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const directory = createProject(
			{
				"jest.config.luau":
					"do end\nreturn { test = { testMatch = {}, snapshotFormat = {} } }",
			},
			onTestFinished,
		);
		const config = await loadConfig({ cwd: directory });

		expect(config.testMatch).toStrictEqual([]);
		expect(config.snapshotFormat).toStrictEqual({});
	});

	it("should name both configs before evaluating a conflicting script", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const directory = createProject(
			{
				"jest.config.luau": "return {}",
				"jest.config.mjs": 'throw new Error("must not run");',
			},
			onTestFinished,
		);

		await expect(loadConfig({ cwd: directory })).rejects.toThrow(
			`Found jest.config.luau, jest.config.mjs in ${directory}. Keep one jest config file.`,
		);
	});

	it.for(["42", '"config"', "true", "nil"])(
		"should name a config returning %s instead of a table",
		async (value, { expect, onTestFinished }) => {
			expect.assertions(1);

			const directory = createProject(
				{ "jest.config.luau": `return ${value}` },
				onTestFinished,
			);

			await expect(loadConfig({ cwd: directory })).rejects.toThrow(
				`Luau config ${path.join(directory, "jest.config.luau")} must return a table`,
			);
		},
	);

	it("should read a typed plain-data top-level config without running it", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		vi.stubEnv("PATH", "");
		vi.stubEnv("JEST_ROBLOX_LUTE_PATH", undefined);
		const directory = createProject(
			{
				"jest.config.luau": [
					'local jest = require("@jest-roblox/config")',
					"",
					"return jest.defineConfig({",
					'\tplaceFile = "luau.rbxl" :: string,',
					'\trootDir = ".",',
					"\ttest = {",
					'\t\ttestMatch = { "**/*.spec" },',
					"\t},",
					"}) :: jest.Config",
					"",
				].join("\n"),
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config.placeFile).toBe("luau.rbxl");
		expect(config.rootDir).toBe(directory);
		expect(config.testMatch).toStrictEqual(["**/*.spec"]);
	});

	it("should run a config that requires a sibling module with lute", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const directory = createProject(
			{
				"jest.config.luau": [
					'local shared = require("./shared")',
					"",
					"return {",
					"\tplaceFile = shared.placeFile,",
					"\ttest = { testMatch = shared.testMatch, testTimeout = 5 * 1000, setupFiles = {} },",
					"}",
					"",
				].join("\n"),
				"shared.luau":
					'return { placeFile = "shared.rbxl", testMatch = { "**/*.test" } }\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config).toMatchObject({
			placeFile: "shared.rbxl",
			setupFiles: [],
			testMatch: ["**/*.test"],
			testTimeout: 5000,
		});
		expect(config.rootDir).toBe(directory);
	});

	it.for([
		["yes", "ci.rbxl"],
		["", "local.rbxl"],
	] as const)(
		"should load the branch for JEST_ROBLOX_BRANCH=%j",
		async ([value, placeFile], { expect, onTestFinished }) => {
			expect.assertions(1);

			vi.stubEnv("JEST_ROBLOX_BRANCH", value);
			const directory = createProject(
				{
					"jest.config.luau": [
						'local process = require("@std/process")',
						"",
						"local branch = process.env.JEST_ROBLOX_BRANCH",
						'return { placeFile = if branch and branch ~= "" then "ci.rbxl" else "local.rbxl" }',
						"",
					].join("\n"),
				},
				onTestFinished,
			);

			const config = await loadConfig({ cwd: directory });

			expect(config.placeFile).toBe(placeFile);
		},
	);

	it("should write the config type before lute runs a config that requires it", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const directory = createProject(
			{
				".luaurc": JSON.stringify({
					aliases: { "jest-roblox": `~/.jest-roblox/typedefs/${packageJson.version}` },
				}),
				"jest.config.luau": [
					'local jest = require("@jest-roblox/config")',
					"",
					"return jest.defineConfig({",
					"\ttest = { testTimeout = 5 * 1000 },",
					"})",
					"",
				].join("\n"),
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config.testTimeout).toBe(5000);
		expect(
			fs.existsSync(
				path.join(
					os.homedir(),
					".jest-roblox",
					"typedefs",
					packageJson.version,
					"config.luau",
				),
			),
		).toBeTrue();
	});

	it("should run a config that holds code through the given child process", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const directory = createProject(
			{
				"jest.config.luau": 'return { placeFile = "place" .. ".rbxl" }\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({
			childProcess: fromAny({
				execFile: luteExecFile({
					value: '{"placeFile":"from-child-process.rbxl"}',
					version: "1.0.1\n",
				}),
			}),
			cwd: directory,
		});

		expect(config.placeFile).toBe("from-child-process.rbxl");
	});

	it("should run JEST_ROBLOX_LUTE_PATH over LUTE_PATH", async ({ expect, onTestFinished }) => {
		expect.assertions(1);

		vi.stubEnv("JEST_ROBLOX_LUTE_PATH", "/tools/jest-lute");
		vi.stubEnv("LUTE_PATH", "/tools/shared-lute");
		const directory = createProject(
			{ "jest.config.luau": 'return { placeFile = "place" .. ".rbxl" }\n' },
			onTestFinished,
		);
		const execFile = vi.fn<ReturnType<typeof luteExecFile>>(
			luteExecFile({ value: '{"placeFile":"x.rbxl"}' }),
		);

		await loadConfig({ childProcess: fromAny({ execFile }), cwd: directory });

		expect(new Set(execFile.mock.calls.map(([binary]) => binary))).toStrictEqual(
			new Set(["/tools/jest-lute"]),
		);
	});

	it("should read a plain-data config when lute is absent", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		vi.stubEnv("PATH", "");
		vi.stubEnv("JEST_ROBLOX_LUTE_PATH", undefined);
		const directory = createProject(
			{
				"jest.config.luau": 'return { placeFile = "plain.rbxl" }',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config.placeFile).toBe("plain.rbxl");
	});

	it("should say lute is needed and name the line when lute is absent", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		vi.stubEnv("PATH", "");
		vi.stubEnv("JEST_ROBLOX_LUTE_PATH", undefined);
		const directory = createProject(
			{
				"jest.config.luau": 'return {\n\tplaceFile = string.lower("A.rbxl"),\n}\n',
			},
			onTestFinished,
		);

		await expect(loadConfig({ cwd: directory })).rejects.toThrow(
			`Luau config ${path.join(directory, "jest.config.luau")}:2 holds a function call, which needs lute to run`,
		);
	});

	it.for([
		['return {\n\tplaceFile = os.getenv("PLACE"),\n}\n', "failed in lute: "],
		['return tonumber("5")\n', "must return a table, but it returned a number"],
		[
			"return { test = { setupFiles = { tostring } } }\n",
			"holds a function inside a list at test.setupFiles[1]. A function value can sit only at a record key.",
		],
	] as const)(
		"should name the file when lute cannot load %j",
		async ([source, message], { expect, onTestFinished }) => {
			expect.assertions(1);

			const directory = createProject({ "jest.config.luau": source }, onTestFinished);

			await expect(loadConfig({ cwd: directory })).rejects.toThrow(
				`Luau config ${path.join(directory, "jest.config.luau")} ${message}`,
			);
		},
	);

	it("should let a script config extend a luau config that holds code", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const directory = createProject(
			{
				"base.luau": "return { timeout = 2 * 1000, test = { verbose = true } }\n",
				"jest.config.mjs":
					'export default { extends: "./base.luau", test: { verbose: false } };\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config.timeout).toBe(2000);
		expect(config.verbose).toBeFalse();
	});

	it("should let a luau function value remove an inherited list item", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const directory = createProject(
			{
				"base.config.mjs":
					'export default { test: { testPathIgnorePatterns: ["/vendor/", "/legacy/"] } };\n',
				"jest.config.luau": [
					"return {",
					'\textends = "./base.config.mjs",',
					"\ttest = {",
					"\t\ttestPathIgnorePatterns = function(below)",
					"\t\t\tlocal kept = {}",
					"\t\t\tfor _, pattern in below do",
					'\t\t\t\tif pattern ~= "/legacy/" and pattern ~= "/out/" then',
					"\t\t\t\t\ttable.insert(kept, pattern)",
					"\t\t\t\tend",
					"\t\t\tend",
					"\t\t\treturn kept",
					"\t\tend,",
					"\t},",
					"}",
				].join("\n"),
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config.testPathIgnorePatterns).toStrictEqual([
			"/vendor/",
			"/node_modules/",
			"/dist/",
		]);
	});

	it("should let a luau config extend a script config", async ({ expect, onTestFinished }) => {
		expect.assertions(2);

		const directory = createProject(
			{
				"base.mjs": "export default { timeout: 2000, test: { verbose: true } };\n",
				"jest.config.luau":
					'return { extends = "./base.mjs", test = { verbose = false } }\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config.timeout).toBe(2000);
		expect(config.verbose).toBeFalse();
	});

	it("should let a luau config extend a ts config", async ({ expect, onTestFinished }) => {
		expect.assertions(2);

		const directory = createProject(
			{
				"base.ts": "export default { timeout: 2500, test: { verbose: true } };\n",
				"jest.config.luau":
					'return { extends = "./base.ts", test = { verbose = false } }\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config.timeout).toBe(2500);
		expect(config.verbose).toBeFalse();
	});

	it("should anchor rootDir on the innermost file of a nested cross-format chain", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(3);

		const directory = createProject(
			{
				"app/jest.config.luau": 'return { extends = "../middle/base.ts" }\n',
				"inner/base.luau": 'return { rootDir = "root", timeout = 4000 }\n',
				"middle/base.ts":
					'export default { extends: "../inner/base.luau", test: { verbose: true } };\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: path.join(directory, "app") });

		expect(config.rootDir).toBe(path.join(directory, "inner", "root"));
		expect(config.timeout).toBe(4000);
		expect(config.verbose).toBeTrue();
	});

	it("should let a script config extend a plain-data luau config", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		const directory = createProject(
			{
				"base.luau": "return { timeout = 3000, test = { verbose = true } }\n",
				"jest.config.ts":
					'export default { extends: "./base.luau", test: { verbose: false } };\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });

		expect(config.timeout).toBe(3000);
		expect(config.verbose).toBeFalse();
	});

	it("should anchor a relative rootDir on the extended luau config's directory", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const directory = createProject(
			{
				"pkg/jest.config.mjs": 'export default { extends: "../shared/base.luau" };\n',
				"shared/base.luau": 'return { rootDir = "root" }\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: path.join(directory, "pkg") });

		expect(config.rootDir).toBe(path.join(directory, "shared", "root"));
	});

	it("should detect an extends cycle across formats", async ({ expect, onTestFinished }) => {
		expect.assertions(1);

		const directory = createProject(
			{
				"jest.config.luau": 'return { extends = "./middle.mjs" }\n',
				"middle.mjs": 'export default { extends: "./jest.config.luau" };\n',
			},
			onTestFinished,
		);

		await expect(loadConfig({ cwd: directory })).rejects.toThrow(
			`Circular extends detected: ${path.join(directory, "jest.config.luau")} -> ${path.join(directory, "middle.mjs")} -> ${path.join(directory, "jest.config.luau")}.`,
		);
	});

	it("should load a luau project config a luau top-level config names", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const directory = createProject(
			{
				"default.project.json": JSON.stringify({
					name: "config-integration",
					tree: ROJO_TREE,
				}),
				"jest.config.luau": 'return { test = { projects = { "src/b" } } }\n',
				"src/b/jest.config.luau": [
					"return {",
					'\tdisplayName = "b-user",',
					'\ttestMatch = { "**/*.spec" },',
					"}",
					"",
				].join("\n"),
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });
		const result = await runJestRobloxAsync({
			cli: { project: ["b-user"], typecheckOnly: true },
			config,
		});

		expect(result).toMatchObject({
			validationExitCode: 2,
			validationMessage: "No test files found in any project\n",
		});
	});

	it("should load a luau project config through its extends chain", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const directory = createProject(
			{
				"default.project.json": JSON.stringify({
					name: "config-integration",
					tree: ROJO_TREE,
				}),
				"jest.config.luau": 'return { test = { projects = { "src/b" } } }\n',
				"src/b/jest.config.luau": 'return { extends = "../shared.luau" }\n',
				"src/shared.luau": 'return { displayName = "b-user" }\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });
		const result = await runJestRobloxAsync({
			cli: { project: ["b-user"], typecheckOnly: true },
			config,
		});

		expect(result).toMatchObject({
			validationExitCode: 2,
			validationMessage: "No test files found in any project\n",
		});
	});

	it("should run a luau project config that holds code with lute", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		const directory = createProject(
			{
				"default.project.json": JSON.stringify({
					name: "config-integration",
					tree: ROJO_TREE,
				}),
				"jest.config.luau": 'return { test = { projects = { "src/b" } } }\n',
				"src/b/jest.config.luau": [
					'local shared = require("./shared")',
					"",
					"return {",
					'\tdisplayName = "b-" .. shared.suffix,',
					"\ttestTimeout = 5 * 1000,",
					"}",
					"",
				].join("\n"),
				"src/b/shared.luau": 'return { suffix = "user" }\n',
			},
			onTestFinished,
		);

		const config = await loadConfig({ cwd: directory });
		const result = await runJestRobloxAsync({
			cli: { project: ["b-user"], typecheckOnly: true },
			config,
		});

		expect(result).toMatchObject({
			validationExitCode: 2,
			validationMessage: "No test files found in any project\n",
		});
	});
});
