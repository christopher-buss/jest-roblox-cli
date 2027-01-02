import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { type } from "arktype";
import * as path from "node:path";
import { describe, it, type TestContext, vi } from "vitest";

import { luteExecFile } from "#test/helpers/lute-exec-file.ts";
import packageJson from "../../../package.json" with { type: "json" };
import type { FileSystem } from "../../file-system/file-system.ts";
import { loadConfigFileAsync } from "./file-loader.ts";

type LuteExecFile = ReturnType<typeof luteExecFile>;

const HOME = path.resolve("/home/user");
const CWD = path.resolve("/project");
const TEMPORARY_DIRECTORY = path.resolve("/tmp");
const TYPE_MODULE = path.join(HOME, ".jest-roblox", "typedefs", packageJson.version, "config.luau");
const SOURCE = { name: "jest", schema: type({ "placeFile?": "string", "timeout?": "number" }) };
const CODE_CONFIG = {
	[path.join(CWD, "jest.config.luau")]: 'return { placeFile = "a" .. ".rbxl" }',
};

function stubEnvironment(
	variables: Record<string, string | undefined>,
	onTestFinished: TestContext["onTestFinished"],
): void {
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	for (const [name, value] of Object.entries(variables)) {
		vi.stubEnv(name, value);
	}
}

function codeConfigFileSystem(): ReturnType<typeof createMemoryFileSystem> {
	const memory = createMemoryFileSystem(CODE_CONFIG);
	memory.volume.mkdirSync(TEMPORARY_DIRECTORY, { recursive: true });
	return memory;
}

describe(loadConfigFileAsync, () => {
	it("should run lute from JEST_ROBLOX_LUTE_PATH before LUTE_PATH", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(2);

		stubEnvironment(
			{ JEST_ROBLOX_LUTE_PATH: "/bin/jest-lute", LUTE_PATH: "/bin/lute" },
			onTestFinished,
		);
		const { fileSystem } = codeConfigFileSystem();
		const execFile = vi.fn<LuteExecFile>(luteExecFile({ value: '{"placeFile":"b.rbxl"}' }));

		const loaded = await loadConfigFileAsync(SOURCE, {
			cwd: CWD,
			seams: {
				childProcess: fromAny({ execFile }),
				fileSystem,
				homeDirectory: HOME,
				temporaryDirectory: TEMPORARY_DIRECTORY,
			},
		});

		expect(loaded).toHaveProperty("config", { placeFile: "b.rbxl" });
		expect(execFile.mock.calls.map(([binary]) => binary)).toStrictEqual([
			"/bin/jest-lute",
			"/bin/jest-lute",
		]);
	});

	it("should write the Luau config types before lute runs", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		stubEnvironment({}, onTestFinished);
		const { fileSystem, volume } = codeConfigFileSystem();
		const typesAtFirstRun: Array<boolean> = [];
		const execFile = vi.fn<LuteExecFile>((...args) => {
			typesAtFirstRun.push(volume.existsSync(TYPE_MODULE));
			return luteExecFile({})(...args);
		});

		await loadConfigFileAsync(SOURCE, {
			cwd: CWD,
			seams: {
				childProcess: fromAny({ execFile }),
				fileSystem,
				homeDirectory: HOME,
				temporaryDirectory: TEMPORARY_DIRECTORY,
			},
		});

		expect(typesAtFirstRun[0]).toBeTrue();
	});

	it("should not write the Luau config types when lute does not run", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		stubEnvironment({}, onTestFinished);
		const { fileSystem, volume } = createMemoryFileSystem({
			[path.join(CWD, "jest.config.luau")]: "return { timeout = 1 }",
		});

		await loadConfigFileAsync(SOURCE, { cwd: CWD, seams: { fileSystem, homeDirectory: HOME } });

		expect(volume.existsSync(TYPE_MODULE)).toBeFalse();
	});

	it("should add a types write failure to a lute failure", async ({ expect, onTestFinished }) => {
		expect.assertions(2);

		stubEnvironment({}, onTestFinished);
		const { fileSystem } = codeConfigFileSystem();
		const readOnlyHome = {
			...fileSystem,
			mkdirSync: () => {
				throw new Error("read-only home");
			},
		};
		const execFile = luteExecFile({ versionError: new Error("lute crashed") });

		const loading = loadConfigFileAsync(SOURCE, {
			cwd: CWD,
			seams: { childProcess: fromAny({ execFile }), fileSystem: readOnlyHome },
		});

		await expect(loading).rejects.toThrow(
			/lute crashed[\s\S]*Could not write the Luau config types/,
		);
		await expect(loading).rejects.toHaveProperty(
			"cause.message",
			expect.stringContaining("lute crashed"),
		);
	});

	it("should try to write the Luau config types once per load", async ({
		expect,
		onTestFinished,
	}) => {
		expect.assertions(1);

		stubEnvironment({}, onTestFinished);
		const { fileSystem } = codeConfigFileSystem();
		const mkdirSync = vi.fn<FileSystem["mkdirSync"]>(() => {
			throw new Error("read-only home");
		});

		await loadConfigFileAsync(SOURCE, {
			cwd: CWD,
			seams: {
				childProcess: fromAny({ execFile: luteExecFile({}) }),
				fileSystem: { ...fileSystem, mkdirSync },
				temporaryDirectory: TEMPORARY_DIRECTORY,
			},
		});

		expect(mkdirSync).toHaveBeenCalledOnce();
	});

	describe("in SEA mode", () => {
		it("should read a JSON config through the file system", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			stubEnvironment({ JEST_ROBLOX_SEA: "true" }, onTestFinished);
			const { fileSystem } = createMemoryFileSystem({
				[path.join(CWD, "jest.config.json")]: '{ "timeout": 5 }',
			});

			const loaded = await loadConfigFileAsync(SOURCE, { cwd: CWD, seams: { fileSystem } });

			expect(loaded).toHaveProperty("config", { timeout: 5 });
		});

		it("should take the default export of a script config", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			stubEnvironment({ JEST_ROBLOX_SEA: "true" }, onTestFinished);
			const file = path.resolve(import.meta.dirname, "../../../test/fixtures/sea.config.mjs");
			const { fileSystem } = createMemoryFileSystem({ [file]: "" });

			const loaded = await loadConfigFileAsync(
				{ name: "jest", schema: type({ "test?": "object" }) },
				{ configFile: file, cwd: CWD, seams: { fileSystem } },
			);

			expect(loaded).toHaveProperty("config", { test: { verbose: true } });
		});

		it("should refuse a JSON config that is not an object", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			stubEnvironment({ JEST_ROBLOX_SEA: "true" }, onTestFinished);
			const file = path.join(CWD, "jest.config.json");
			const { fileSystem } = createMemoryFileSystem({ [file]: "42" });

			await expect(
				loadConfigFileAsync(SOURCE, { cwd: CWD, seams: { fileSystem } }),
			).rejects.toThrowWithMessage(TypeError, `${file} must export a config object`);
		});
	});
});
