import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { type } from "arktype";
import * as path from "node:path";
import { assert, describe, it, vi } from "vitest";

import { writingRojoExec } from "#test/helpers/unit/rojo-exec.ts";
import type { FileSystem } from "../../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../../process/child-process.ts";
import { installRunnerPluginAsync } from "./runner-plugin.ts";

const projectSchema = type({ tree: "object" });

const PLUGINS = "/plugins";
const HOME = "/home/me";
const USAGE = "/home/me/Library/Caches/jest-roblox/managed-plugins";
const STAGING = "/repo/.jest-roblox/studio-cli/plugin";
const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 10);

const SOURCES = [
	{
		path: "plugin/plugin.project.json",
		text: JSON.stringify({
			name: "JestRobloxRunner",
			tree: { $path: "src", shared: { $path: "../luau" } },
		}),
	},
	{ path: "plugin/src/test-in-run-mode.server.luau", text: "-- runner" },
	{ path: "luau/runner.luau", text: "return {}" },
];

type BuildAsync = (projectPath: string, outputPath: string) => Promise<void>;

type InstallOptions = Parameters<typeof installRunnerPluginAsync>[0];

type RojoExec = (
	file: string,
	args: Array<string>,
	options: object,
	callback: (error: Error | null, stdout: string, stderr: string) => void,
) => void;

function fakeRojo(fileSystem: FileSystem) {
	return vi.fn<BuildAsync>(async (_projectPath, outputPath) => {
		fileSystem.writeFileSync(outputPath, "rbxm-bytes");
	});
}

function rojoChildProcess(fileSystem: FileSystem) {
	const execFile = vi.fn<RojoExec>(writingRojoExec({ bytes: "rbxm-bytes", fileSystem }));
	return { childProcess: fromAny<ChildProcessRunner, unknown>({ execFile }), execFile };
}

function rojoBuilding(buildAsync: BuildAsync): ChildProcessRunner {
	const execFile = vi.fn<RojoExec>((...[file, args, , callback]) => {
		if (file !== "rojo") {
			callback(null, "", "");
			return;
		}

		void buildAsync(args[1]!, args[3]!).then(() => {
			callback(null, "", "");
		});
	});
	return fromAny<ChildProcessRunner, unknown>({ execFile });
}

function childAnswering({
	answers,
	fileSystem,
}: {
	readonly answers: Record<string, string>;
	readonly fileSystem: FileSystem;
}) {
	const buildWithRojo = writingRojoExec({ bytes: "rbxm-bytes", fileSystem });
	const execFile = vi.fn<RojoExec>((...[file, args, execOptions, callback]) => {
		if (file === "rojo") {
			buildWithRojo(file, args, execOptions, callback);
			return;
		}

		callback(null, answers[args.at(-1)!] ?? "", "");
	});
	return { childProcess: fromAny<ChildProcessRunner, unknown>({ execFile }), execFile };
}

function checkedDirectories(execFile: ReturnType<typeof childAnswering>["execFile"]) {
	return execFile.mock.calls.filter(([file]) => file !== "rojo").map(([, args]) => args.at(-1));
}

function options(
	fileSystem: FileSystem,
	{
		buildAsync = fakeRojo(fileSystem),
		...overrides
	}: Partial<InstallOptions> & { buildAsync?: BuildAsync } = {},
): InstallOptions {
	return {
		childProcess: rojoBuilding(buildAsync),
		environment: {},
		fileSystem,
		homeDirectory: HOME,
		now: NOW,
		platform: "darwin",
		pluginsDirectory: PLUGINS,
		sources: SOURCES,
		version: "1.2.3",
		workDirectory: "/repo/.jest-roblox/studio-cli",
		...overrides,
	};
}

async function installManagedPluginAsync(
	install: InstallOptions,
): Promise<NonNullable<Awaited<ReturnType<typeof installRunnerPluginAsync>>>> {
	const installed = await installRunnerPluginAsync(install);
	assert(installed !== undefined);
	return installed;
}

function removingTogether(disk: FileSystem, files: ReadonlyArray<string>): FileSystem {
	const names = new Set(files.map((file) => path.basename(file)));
	return {
		...disk,
		rmSync: (target, rmOptions) => {
			disk.rmSync(target, rmOptions);
			if (names.has(path.basename(String(target)))) {
				for (const file of files) {
					disk.rmSync(file, { force: true });
				}
			}
		},
	};
}

function removingBeforeStat(disk: FileSystem, removed: string): FileSystem {
	return {
		...disk,
		statSync: fromAny((...[file, statOptions]: Parameters<FileSystem["statSync"]>) => {
			if (path.basename(String(file)) === path.basename(removed)) {
				disk.rmSync(removed, { force: true });
			}

			return disk.statSync(file, statOptions);
		}),
	};
}

function refusingPluginStat(disk: FileSystem): FileSystem {
	return {
		...disk,
		statSync: fromAny((...[file, statOptions]: Parameters<FileSystem["statSync"]>) => {
			if (path.basename(path.dirname(String(file))) === path.basename(PLUGINS)) {
				throw new Error("EPERM");
			}

			return disk.statSync(file, statOptions);
		}),
	};
}

function managedFile(key: string): string {
	return `${PLUGINS}/JestRobloxRunner.cli-${key}.rbxm`;
}

function usageMark(key: string): string {
	return `${USAGE}/JestRobloxRunner.cli-${key}.rbxm`;
}

describe("runner-plugin", () => {
	describe("managed plugin install", () => {
		it("should build and install the managed plugin when its key is missing", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();

			const { key } = await installManagedPluginAsync(options(fileSystem));

			expect(key).toMatch(/^g2-1\.2\.3-[\da-f]{8}$/);
			expect(fileSystem.readFileSync(managedFile(key), "utf8")).toBe("rbxm-bytes");
		});

		it("should build the plugin's tree around the run-mode runner, without the edit-mode client", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			let tree: unknown;
			const buildAsync = vi.fn<BuildAsync>(async (projectPath, output) => {
				({ tree } = projectSchema.assert(
					JSON.parse(fileSystem.readFileSync(projectPath, "utf8")),
				));
				fileSystem.writeFileSync(output, "rbxm-bytes");
			});

			await installManagedPluginAsync(options(fileSystem, { buildAsync }));

			expect(tree).toStrictEqual({
				"$className": "Folder",
				"pluginKey": { $path: "src/pluginKey.luau" },
				"shared": { $path: "../luau" },
				"test-in-run-mode": { $path: "src/test-in-run-mode.server.luau" },
				"version": { $path: "src/version.luau" },
			});
		});

		it("should stamp the plugin with its key and the CLI version", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const modules: Array<string> = [];
			const buildAsync = vi.fn<BuildAsync>(async (_project, output) => {
				for (const module of ["pluginKey", "version"]) {
					modules.push(
						fileSystem.readFileSync(`${STAGING}/plugin/src/${module}.luau`, "utf8"),
					);
				}

				fileSystem.writeFileSync(output, "rbxm-bytes");
			});

			const { key } = await installManagedPluginAsync(options(fileSystem, { buildAsync }));

			expect(modules[0]).toBe(`--!strict\nreturn "${key}"\n`);
			expect(modules[1]).toBe('--!strict\nreturn "1.2.3"\n');
		});

		it("should give an edited source a key of its own", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const edited = [...SOURCES.slice(0, 2), { path: "luau/runner.luau", text: "return 1" }];

			const first = await installManagedPluginAsync(options(fileSystem));
			const second = await installManagedPluginAsync(
				options(fileSystem, { sources: edited }),
			);

			expect(second.key).not.toBe(first.key);
		});

		it("should build from a staging tree cleared of a previous build", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({ [`${STAGING}/luau/removed.luau`]: "" });
			let wasStaleKept = true;
			const buildAsync = vi.fn<BuildAsync>(async (_project, output) => {
				wasStaleKept = fileSystem.existsSync(`${STAGING}/luau/removed.luau`);
				fileSystem.writeFileSync(output, "rbxm-bytes");
			});

			await installManagedPluginAsync(options(fileSystem, { buildAsync }));

			expect(wasStaleKept).toBeFalse();
		});

		it("should keep a plugin another run published while this one was building", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { key } = await installManagedPluginAsync(
				options(createMemoryFileSystem().fileSystem),
			);
			const { fileSystem } = createMemoryFileSystem();
			const buildAsync = vi.fn<BuildAsync>(async (_project, output) => {
				fileSystem.mkdirSync(PLUGINS, { recursive: true });
				fileSystem.writeFileSync(managedFile(key), "loaded-by-studio");
				fileSystem.writeFileSync(output, "rbxm-bytes");
			});

			await installManagedPluginAsync(options(fileSystem, { buildAsync }));

			expect(fileSystem.readFileSync(managedFile(key), "utf8")).toBe("loaded-by-studio");
		});

		it("should refuse sources that carry no plugin project", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			await expect(
				installManagedPluginAsync(options(fileSystem, { sources: SOURCES.slice(1) })),
			).rejects.toThrow("runner plugin sources carry no plugin/plugin.project.json");
		});

		it("should reuse the installed plugin and mark it used outside the plugins folder", async ({
			expect,
		}) => {
			expect.assertions(5);

			const { fileSystem } = createMemoryFileSystem();
			const { key } = await installManagedPluginAsync(options(fileSystem));
			const installedAt = new Date(NOW - HOUR_MS);
			fileSystem.utimesSync(managedFile(key), installedAt, installedAt);
			const buildAsync = fakeRojo(fileSystem);

			await installManagedPluginAsync(options(fileSystem, { buildAsync }));

			expect(buildAsync).not.toHaveBeenCalled();
			expect(fileSystem.readFileSync(managedFile(key), "utf8")).toBe("rbxm-bytes");
			expect(fileSystem.statSync(managedFile(key)).mtimeMs).toBe(installedAt.getTime());
			expect(fileSystem.statSync(usageMark(key)).mtimeMs).toBe(NOW);
			expect(fileSystem.readFileSync(usageMark(key), "utf8")).toBe("");
		});

		it("should delete other managed plugins idle for a day, and keep the rest", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const idleFor = {
				[`${PLUGINS}/JestRobloxRunner-0.3.0.rbxm`]: 25 * HOUR_MS,
				[`${PLUGINS}/JestRobloxRunner.rbxm`]: 25 * HOUR_MS,
				[managedFile("g2-0.9.0-aaaaaaaa")]: 25 * HOUR_MS,
				[managedFile("g2-1.0.0-bbbbbbbb")]: HOUR_MS,
				[managedFile("g2-1.0.0-cccccccc")]: 24 * HOUR_MS,
			};
			fileSystem.mkdirSync(PLUGINS, { recursive: true });
			for (const [file, idleMs] of Object.entries(idleFor)) {
				fileSystem.writeFileSync(file, "");
				fileSystem.utimesSync(file, new Date(NOW - idleMs), new Date(NOW - idleMs));
			}

			const { key } = await installManagedPluginAsync(options(fileSystem));

			expect(fileSystem.readdirSync(PLUGINS).toSorted()).toStrictEqual(
				[
					"JestRobloxRunner-0.3.0.rbxm",
					"JestRobloxRunner.cli-g2-1.0.0-bbbbbbbb.rbxm",
					"JestRobloxRunner.cli-g2-1.0.0-cccccccc.rbxm",
					`JestRobloxRunner.cli-${key}.rbxm`,
					"JestRobloxRunner.rbxm",
				].toSorted(),
			);
		});

		it("should judge idleness by the usage mark where one exists, and drop idle marks", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const ages = {
				[managedFile("g2-1.0.0-aaaaaaaa")]: 25 * HOUR_MS,
				[managedFile("g2-1.0.0-bbbbbbbb")]: 25 * HOUR_MS,
				[usageMark("g2-1.0.0-aaaaaaaa")]: HOUR_MS,
				[usageMark("g2-1.0.0-bbbbbbbb")]: 25 * HOUR_MS,
				[usageMark("g2-1.0.0-cccccccc")]: 25 * HOUR_MS,
			};
			fileSystem.mkdirSync(PLUGINS, { recursive: true });
			fileSystem.mkdirSync(USAGE, { recursive: true });
			for (const [file, ageMs] of Object.entries(ages)) {
				fileSystem.writeFileSync(file, "");
				fileSystem.utimesSync(file, new Date(NOW - ageMs), new Date(NOW - ageMs));
			}

			const { key } = await installManagedPluginAsync(options(fileSystem));

			expect(fileSystem.readdirSync(PLUGINS).toSorted()).toStrictEqual(
				[
					"JestRobloxRunner.cli-g2-1.0.0-aaaaaaaa.rbxm",
					`JestRobloxRunner.cli-${key}.rbxm`,
				].toSorted(),
			);
			expect(fileSystem.readdirSync(USAGE).toSorted()).toStrictEqual(
				[
					"JestRobloxRunner.cli-g2-1.0.0-aaaaaaaa.rbxm",
					`JestRobloxRunner.cli-${key}.rbxm`,
				].toSorted(),
			);
		});

		it("should delete managed plugins of an older generation however recently used", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const fresh = [
				managedFile("1.0.0-aaaaaaaa"),
				managedFile("g1-1.0.0-bbbbbbbb"),
				managedFile("g3-1.0.0-cccccccc"),
				usageMark("1.0.0-aaaaaaaa"),
			];
			fileSystem.mkdirSync(PLUGINS, { recursive: true });
			fileSystem.mkdirSync(USAGE, { recursive: true });
			for (const file of fresh) {
				fileSystem.writeFileSync(file, "");
				fileSystem.utimesSync(file, new Date(NOW), new Date(NOW));
			}

			const { key } = await installManagedPluginAsync(options(fileSystem));

			expect(fileSystem.readdirSync(PLUGINS).toSorted()).toStrictEqual(
				[
					"JestRobloxRunner.cli-g3-1.0.0-cccccccc.rbxm",
					`JestRobloxRunner.cli-${key}.rbxm`,
				].toSorted(),
			);
		});

		it("should keep a used plugin after a run with another plugins folder", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const file = managedFile("g2-1.0.0-aaaaaaaa");
			const mark = usageMark("g2-1.0.0-aaaaaaaa");
			fileSystem.mkdirSync(PLUGINS, { recursive: true });
			fileSystem.mkdirSync(USAGE, { recursive: true });
			fileSystem.writeFileSync(file, "");
			fileSystem.writeFileSync(mark, "");
			fileSystem.utimesSync(file, new Date(NOW - 25 * HOUR_MS), new Date(NOW - 25 * HOUR_MS));
			fileSystem.utimesSync(mark, new Date(NOW - HOUR_MS), new Date(NOW - HOUR_MS));

			await installManagedPluginAsync(
				options(fileSystem, { pluginsDirectory: "/other-home/plugins" }),
			);
			await installManagedPluginAsync(options(fileSystem));

			expect(fileSystem.existsSync(file)).toBeTrue();
		});

		it("should let a concurrent sweep take a stale plugin and mark first", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem: disk } = createMemoryFileSystem();
			const stalePlugin = managedFile("g2-1.0.0-aaaaaaaa");
			const orphanMark = usageMark("g2-1.0.0-bbbbbbbb");
			disk.mkdirSync(PLUGINS, { recursive: true });
			disk.mkdirSync(USAGE, { recursive: true });
			for (const file of [stalePlugin, orphanMark]) {
				disk.writeFileSync(file, "");
				disk.utimesSync(file, new Date(NOW - 25 * HOUR_MS), new Date(NOW - 25 * HOUR_MS));
			}

			const fileSystem = {
				...disk,
				rmSync: (target, rmOptions) => {
					disk.rmSync(target, { force: true });
					disk.rmSync(target, rmOptions);
				},
			} satisfies FileSystem;

			await installManagedPluginAsync(options(fileSystem));

			expect(disk.existsSync(stalePlugin)).toBeFalse();
			expect(disk.existsSync(orphanMark)).toBeFalse();
		});

		it("should pass over a mark that a concurrent sweep takes after the listing", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem: disk } = createMemoryFileSystem();
			const first = usageMark("g2-1.0.0-aaaaaaaa");
			const second = usageMark("g2-1.0.0-bbbbbbbb");
			disk.mkdirSync(USAGE, { recursive: true });
			for (const mark of [first, second]) {
				disk.writeFileSync(mark, "");
				disk.utimesSync(mark, new Date(NOW - 25 * HOUR_MS), new Date(NOW - 25 * HOUR_MS));
			}

			const fileSystem = removingTogether(disk, [first, second]);

			const { key } = await installManagedPluginAsync(options(fileSystem));

			expect(disk.readdirSync(USAGE)).toStrictEqual([`JestRobloxRunner.cli-${key}.rbxm`]);
		});

		it("should pass over a plugin that a concurrent sweep takes after the listing", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem: disk } = createMemoryFileSystem();
			const taken = managedFile("g2-1.0.0-aaaaaaaa");
			disk.mkdirSync(PLUGINS, { recursive: true });
			disk.writeFileSync(taken, "");
			const fileSystem = removingBeforeStat(disk, taken);

			const { key } = await installManagedPluginAsync(options(fileSystem));

			expect(disk.readdirSync(PLUGINS)).toStrictEqual([`JestRobloxRunner.cli-${key}.rbxm`]);
		});

		it("should keep a mark that is exactly at the idle limit", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const mark = usageMark("g2-1.0.0-aaaaaaaa");
			fileSystem.mkdirSync(USAGE, { recursive: true });
			fileSystem.writeFileSync(mark, "");
			fileSystem.utimesSync(mark, new Date(NOW - 24 * HOUR_MS), new Date(NOW - 24 * HOUR_MS));

			await installManagedPluginAsync(options(fileSystem));

			expect(fileSystem.existsSync(mark)).toBeTrue();
		});

		it("should name the jest-roblox plugins it does not manage", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({
				[`${PLUGINS}/jest-old.rbxmx`]: "",
				[`${PLUGINS}/JestRobloxRunner.rbxm`]: "",
				[`${PLUGINS}/OtherPlugin.rbxm`]: "",
			});

			const { manualPlugins } = await installManagedPluginAsync(options(fileSystem));

			expect(manualPlugins.toSorted()).toStrictEqual([
				"JestRobloxRunner.rbxm",
				"jest-old.rbxmx",
			]);
		});
	});

	describe("describeFolder", () => {
		it("should list each managed plugin with its age and name the one asked for", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({ [`${PLUGINS}/Other.rbxm`]: "" });
			const { key, describeFolder } = await installManagedPluginAsync(options(fileSystem));
			const other = managedFile("g2-1.0.0-aaaaaaaa");
			fileSystem.writeFileSync(other, "");
			fileSystem.utimesSync(other, new Date(NOW - HOUR_MS), new Date(NOW - HOUR_MS));
			fileSystem.utimesSync(managedFile(key), new Date(NOW - 4000), new Date(NOW - 4000));

			expect(describeFolder!(NOW)).toBe(
				"The plugins folder that this run installed into holds the plugin asked for. " +
					`Its managed plugins: g2-1.0.0-aaaaaaaa (3600 s old), ${key} (4 s old). ` +
					"A managed copy that is not in this list was deleted during the run or came from another folder. " +
					"If Studio loads plugins from another folder, set `pluginsDirectory` to it.",
			);
		});

		it("should say that the plugin asked for is gone", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const { key, describeFolder } = await installManagedPluginAsync(options(fileSystem));
			fileSystem.rmSync(managedFile(key));

			expect(describeFolder!(NOW)).toBe(
				"The plugins folder that this run installed into does not hold the plugin asked for. " +
					"Its managed plugins: none. " +
					"A managed copy that is not in this list was deleted during the run or came from another folder. " +
					"If Studio loads plugins from another folder, set `pluginsDirectory` to it.",
			);
		});

		it("should leave out a plugin that disappears after the listing", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem: disk } = createMemoryFileSystem();
			const taken = managedFile("g2-1.0.0-aaaaaaaa");
			const { key, describeFolder } = await installManagedPluginAsync(
				options(removingBeforeStat(disk, taken)),
			);
			disk.writeFileSync(taken, "");
			disk.utimesSync(managedFile(key), new Date(NOW), new Date(NOW));

			expect(describeFolder!(NOW)).toContain(
				`holds the plugin asked for. Its managed plugins: ${key} (0 s old). `,
			);
		});

		it("should list a plugin whose age cannot be read", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem: disk } = createMemoryFileSystem();
			const { key, describeFolder } = await installManagedPluginAsync(
				options(refusingPluginStat(disk)),
			);

			expect(describeFolder!(NOW)).toContain(
				`holds the plugin asked for. Its managed plugins: ${key} (age not known). `,
			);
		});

		it("should say that the folder cannot be read", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const { describeFolder } = await installManagedPluginAsync(options(fileSystem));
			fileSystem.rmSync(PLUGINS, { recursive: true });

			expect(describeFolder!(NOW)).toBe(
				"The plugins folder that this run installed into cannot be read.",
			);
		});
	});

	describe(installRunnerPluginAsync, () => {
		it("should create a missing plugins folder on macOS after it checks the parent", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const { childProcess, execFile } = childAnswering({
				answers: { "/home/me/Documents/Roblox/Plugins": "ENOENT" },
				fileSystem,
			});

			const { key } = await installManagedPluginAsync(
				options(fileSystem, { childProcess, pluginsDirectory: undefined }),
			);

			expect(checkedDirectories(execFile)).toStrictEqual([
				"/home/me/Documents/Roblox/Plugins",
				"/home/me/Documents/Roblox",
			]);
			expect(fileSystem.readdirSync("/home/me/Documents/Roblox/Plugins")).toStrictEqual([
				`JestRobloxRunner.cli-${key}.rbxm`,
			]);
		});

		it("should touch no file when macOS refuses the plugins folder", async ({ expect }) => {
			expect.assertions(3);

			const { fileSystem } = createMemoryFileSystem();
			const { childProcess, execFile } = childAnswering({
				answers: { [PLUGINS]: "EPERM" },
				fileSystem,
			});

			await expect(
				installRunnerPluginAsync(options(fileSystem, { childProcess })),
			).rejects.toThrow(
				`Access to the Studio plugins folder ${PLUGINS} was refused (EPERM).`,
			);

			expect(execFile).toHaveBeenCalledOnce();
			expect(fileSystem.readdirSync("/")).toStrictEqual([]);
		});

		it("should check the plugins folder on each macOS install", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const { childProcess, execFile } = childAnswering({ answers: {}, fileSystem });

			await installRunnerPluginAsync(options(fileSystem, { childProcess }));
			await installRunnerPluginAsync(options(fileSystem, { childProcess }));

			expect(checkedDirectories(execFile)).toStrictEqual([PLUGINS, PLUGINS]);
		});

		it("should start no check child on Windows", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const { childProcess, execFile } = childAnswering({ answers: {}, fileSystem });

			await installRunnerPluginAsync(
				options(fileSystem, {
					childProcess,
					environment: { LOCALAPPDATA: "/local" },
					platform: "win32",
				}),
			);

			expect(execFile.mock.calls.map(([file]) => file)).toStrictEqual(["rojo"]);
		});

		it("should install nothing where the OS has no known plugins folder", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const { childProcess, execFile } = rojoChildProcess(fileSystem);

			const install = await installRunnerPluginAsync({
				childProcess,
				fileSystem,
				platform: "linux",
				workDirectory: "/repo/.jest-roblox/studio-cli",
			});

			expect(install).toBeUndefined();
			expect(execFile).not.toHaveBeenCalled();
		});

		it("should build the runner plugin with rojo into the Windows plugins folder", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const { childProcess, execFile } = rojoChildProcess(fileSystem);

			const install = await installRunnerPluginAsync({
				childProcess,
				environment: { LOCALAPPDATA: "/local" },
				fileSystem,
				platform: "win32",
				workDirectory: "/repo/.jest-roblox/studio-cli",
			});

			expect(execFile).toHaveBeenCalledWith(
				"rojo",
				[
					"build",
					expect.stringMatching(
						/studio-cli[/\\]plugin[/\\]plugin[/\\]managed\.project\.json$/,
					),
					"-o",
					expect.any(String),
				],
				expect.anything(),
				expect.any(Function),
			);
			expect(
				fileSystem.existsSync(
					`/local/Roblox/Plugins/JestRobloxRunner.cli-${install!.key}.rbxm`,
				),
			).toBeTrue();
		});

		it.for([
			{
				discovery: { environment: { LOCALAPPDATA: "/local" }, platform: "win32" as const },
				usageDirectory: "/local/jest-roblox/managed-plugins",
			},
			{
				discovery: {
					environment: {},
					homeDirectory: "/home/me",
					platform: "darwin" as const,
				},
				usageDirectory: "/home/me/Library/Caches/jest-roblox/managed-plugins",
			},
		])(
			"should mark the plugin used in $usageDirectory",
			async ({ discovery, usageDirectory }, { expect }) => {
				expect.assertions(1);

				const { fileSystem } = createMemoryFileSystem();
				const { childProcess } = rojoChildProcess(fileSystem);

				const install = await installRunnerPluginAsync({
					childProcess,
					fileSystem,
					workDirectory: "/repo/.jest-roblox/studio-cli",
					...discovery,
				});

				expect(
					fileSystem.existsSync(
						`${usageDirectory}/JestRobloxRunner.cli-${install!.key}.rbxm`,
					),
				).toBeTrue();
			},
		);

		it.for([
			{ environment: {}, pluginsDirectory: "/custom/Plugins", source: "pluginsDirectory" },
			{
				environment: { JEST_ROBLOX_PLUGINS_DIR: "/custom/Plugins" },
				pluginsDirectory: undefined,
				source: "JEST_ROBLOX_PLUGINS_DIR",
			},
		])(
			"should install into and sweep the folder $source names",
			async (discovery, { expect }) => {
				expect.assertions(2);

				const idlePlugin = "/custom/Plugins/JestRobloxRunner.cli-g2-1.0.0-aaaaaaaa.rbxm";
				const { fileSystem } = createMemoryFileSystem({ [idlePlugin]: "" });
				fileSystem.utimesSync(
					idlePlugin,
					new Date(NOW - 25 * HOUR_MS),
					new Date(NOW - 25 * HOUR_MS),
				);
				const { childProcess } = rojoChildProcess(fileSystem);

				const install = await installRunnerPluginAsync({
					childProcess,
					environment: discovery.environment,
					fileSystem,
					homeDirectory: "/Users/dev",
					platform: "darwin",
					pluginsDirectory: discovery.pluginsDirectory,
					workDirectory: "/repo/.jest-roblox/studio-cli",
				});

				expect(fileSystem.readdirSync("/custom/Plugins")).toStrictEqual([
					`JestRobloxRunner.cli-${install!.key}.rbxm`,
				]);
				expect(fileSystem.existsSync("/Users/dev/Documents/Roblox/Plugins")).toBeFalse();
			},
		);

		it("should keep the per-OS plugins folder over an empty JEST_ROBLOX_PLUGINS_DIR", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();
			const { childProcess } = rojoChildProcess(fileSystem);

			const install = await installRunnerPluginAsync({
				childProcess,
				environment: { JEST_ROBLOX_PLUGINS_DIR: "" },
				fileSystem,
				homeDirectory: "/Users/dev",
				platform: "darwin",
				workDirectory: "/repo/.jest-roblox/studio-cli",
			});

			expect(
				fileSystem.existsSync(
					`/Users/dev/Documents/Roblox/Plugins/JestRobloxRunner.cli-${install!.key}.rbxm`,
				),
			).toBeTrue();
		});
	});
});
