import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import type { RojoResolver } from "@isentinel/rojo-utils";
import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import { describe, it, vi } from "vitest";

import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import { readingVolume } from "#test/helpers/unit/volume-tsconfig-reader.ts";
import type { ResolvedConfig } from "../resolved/resolved-config.ts";
import { createSetupResolver, resolveAllSetupFilePaths } from "./setup-resolver.ts";

const CONFIG_DIRECTORY = path.resolve("/project");
const ROJO_CONFIG_PATH = path.join(CONFIG_DIRECTORY, "default.project.json");

function createReaders() {
	const { fileSystem } = createMemoryFileSystem();
	return { fileSystem, tsconfigReader: readingVolume(fileSystem) };
}

function at(relativePath: string): string {
	return path.join(CONFIG_DIRECTORY, relativePath);
}

function stubRojoResolver(mapping: Record<string, Array<string>>) {
	return vi.fn<typeof RojoResolver.fromPath>(() => {
		return fromAny({
			getRbxPathFromFilePath(filePath: string) {
				return mapping[filePath];
			},
		});
	});
}

function makeResolver(
	createResolver: typeof RojoResolver.fromPath,
	{
		files = {},
		...overrides
	}: Partial<Parameters<typeof createSetupResolver>[0]> & {
		files?: Record<string, string>;
	} = {},
) {
	const { fileSystem } = createMemoryFileSystem(files, CONFIG_DIRECTORY);
	return createSetupResolver({
		configDirectory: CONFIG_DIRECTORY,
		createResolver,
		fileSystem,
		rojoConfigPath: ROJO_CONFIG_PATH,
		tsconfigReader: readingVolume(fileSystem),
		...overrides,
	});
}

function tsconfig(compilerOptions: Record<string, unknown>): string {
	return JSON.stringify({ compilerOptions });
}

describe("setup-resolver", () => {
	describe(createSetupResolver, () => {
		describe("relative Luau output paths", () => {
			it("should resolve a relative path with a Luau extension", ({ expect }) => {
				expect.assertions(1);

				const createResolver = stubRojoResolver({
					[at("out/client/test-setup.luau")]: [
						"ReplicatedStorage",
						"client",
						"test-setup",
					],
				});
				const resolve = makeResolver(createResolver);

				expect(resolve("./out/client/test-setup.luau")).toBe(
					"ReplicatedStorage/client/test-setup",
				);
			});

			it("should resolve a relative path without extension", ({ expect }) => {
				expect.assertions(1);

				const createResolver = stubRojoResolver({
					[at("out/client/test-setup")]: ["ReplicatedStorage", "client", "test-setup"],
				});
				const resolve = makeResolver(createResolver);

				expect(resolve("./out/client/test-setup")).toBe(
					"ReplicatedStorage/client/test-setup",
				);
			});

			it("should resolve ../ relative paths", ({ expect }) => {
				expect.assertions(1);

				const createResolver = stubRojoResolver({
					[at("out/server/bootstrap")]: ["ServerScriptService", "server", "bootstrap"],
				});
				const resolve = makeResolver(createResolver, { configDirectory: at("config") });

				expect(resolve("../out/server/bootstrap")).toBe(
					"ServerScriptService/server/bootstrap",
				);
			});

			it("should throw when relative path has no rojo tree match", ({ expect }) => {
				expect.assertions(1);

				const resolve = makeResolver(stubRojoResolver({}));

				expect(() => resolve("./out/unknown/test-setup")).toThrowWithMessage(
					Error,
					`No matching path found in rojo project tree for "./out/unknown/test-setup" (resolved to: ${at("out/unknown/test-setup")})`,
				);
			});
		});

		describe("relative TypeScript paths", () => {
			it("should resolve a source file to the Luau output its tsconfig compiles", ({
				expect,
			}) => {
				expect.assertions(1);

				const createResolver = stubRojoResolver({
					[at("out/client/test-setup.luau")]: [
						"ReplicatedStorage",
						"client",
						"test-setup",
					],
				});
				const resolve = makeResolver(createResolver, {
					files: { "tsconfig.json": tsconfig({ outDir: "out", rootDir: "src" }) },
				});

				expect(resolve("./src/client/test-setup.ts")).toBe(
					"ReplicatedStorage/client/test-setup",
				);
			});

			it("should resolve a tsx source file under a rootDir of dot", ({ expect }) => {
				expect.assertions(1);

				const createResolver = stubRojoResolver({
					[at("out-test/test/setup.luau")]: ["ReplicatedStorage", "test", "setup"],
				});
				const resolve = makeResolver(createResolver, {
					files: {
						"tsconfig.json": tsconfig({
							outDir: "out-test",
							rootDirs: ["src", "test"],
						}),
					},
				});

				expect(resolve("./test/setup.tsx")).toBe("ReplicatedStorage/test/setup");
			});

			it("should resolve an index source file to its init module", ({ expect }) => {
				expect.assertions(1);

				const createResolver = stubRojoResolver({
					[at("out/setup/init.luau")]: ["ReplicatedStorage", "setup"],
				});
				const resolve = makeResolver(createResolver, {
					files: { "tsconfig.json": tsconfig({ outDir: "out", rootDir: "src" }) },
				});

				expect(resolve("./src/setup/index.ts")).toBe("ReplicatedStorage/setup");
			});

			it("should take the first output the rojo tree maps", ({ expect }) => {
				expect.assertions(1);

				const createResolver = stubRojoResolver({
					[at("out/setup.luau")]: ["ReplicatedStorage", "setup"],
				});
				const resolve = makeResolver(createResolver, {
					files: {
						"tsconfig.json": tsconfig({ outDir: "out", rootDir: "src" }),
						"tsconfig.spec.json": tsconfig({ outDir: "out-test", rootDir: "." }),
					},
				});

				expect(resolve("./src/setup.ts")).toBe("ReplicatedStorage/setup");
			});

			it("should name every output it tried when the rojo tree maps none", ({ expect }) => {
				expect.assertions(1);

				const resolve = makeResolver(stubRojoResolver({}), {
					files: {
						"tsconfig.json": tsconfig({ outDir: "out", rootDir: "src" }),
						"tsconfig.spec.json": tsconfig({ outDir: "out-test", rootDir: "." }),
					},
				});

				expect(() => resolve("./src/setup.ts")).toThrowWithMessage(
					Error,
					`No matching path found in rojo project tree for "./src/setup.ts" (resolved to: ${at("out-test/src/setup.luau")}, ${at("out/setup.luau")})`,
				);
			});

			it("should skip a tsconfig whose rootDir does not hold the source", ({ expect }) => {
				expect.assertions(1);

				const resolve = makeResolver(stubRojoResolver({}), {
					files: { "tsconfig.json": tsconfig({ outDir: "out", rootDir: "src" }) },
				});

				expect(() => resolve("./test/setup.ts")).toThrowWithMessage(
					Error,
					'No tsconfig rootDir contains the setup file "./test/setup.ts".',
				);
			});

			it("should skip a rootDir of dot for a source outside the config directory", ({
				expect,
			}) => {
				expect.assertions(1);

				const resolve = makeResolver(stubRojoResolver({}), {
					files: { "tsconfig.json": tsconfig({ outDir: "out", rootDir: "." }) },
				});

				expect(() => resolve("../setup.ts")).toThrowWithMessage(
					Error,
					'No tsconfig rootDir contains the setup file "../setup.ts".',
				);
			});
		});

		describe("package specifiers", () => {
			it("should resolve the runtime export of a scoped package", ({ expect }) => {
				expect.assertions(1);

				const createResolver = stubRojoResolver({
					[at("node_modules/@rbxts/test-utils/out/setup.luau")]: [
						"ReplicatedStorage",
						"rbxts_include",
						"node_modules",
						"@rbxts",
						"test-utils",
						"setup",
					],
				});
				const resolve = makeResolver(createResolver, {
					files: {
						"node_modules/@rbxts/test-utils/package.json": JSON.stringify({
							exports: {
								"./setup": {
									default: "./out/setup.luau",
									source: "./src/setup.ts",
								},
							},
						}),
					},
				});

				expect(resolve("@rbxts/test-utils/setup")).toBe(
					"ReplicatedStorage/rbxts_include/node_modules/@rbxts/test-utils/setup",
				);
			});

			it("should throw when package cannot be resolved", ({ expect }) => {
				expect.assertions(1);

				const resolve = makeResolver(stubRojoResolver({}));

				expect(() => resolve("@nonexistent/pkg/setup")).toThrowWithMessage(
					Error,
					/could not resolve module/i,
				);
			});

			it("should throw when resolved package path has no rojo tree match", ({ expect }) => {
				expect.assertions(1);

				const resolve = makeResolver(stubRojoResolver({}), {
					files: {
						"node_modules/pkg/init.luau": "return nil",
						"node_modules/pkg/package.json": "{}",
					},
				});

				expect(() => resolve("pkg")).toThrowWithMessage(
					Error,
					`No matching path found in rojo project tree for "pkg" (resolved to: ${at("node_modules/pkg/init.luau")})`,
				);
			});
		});
	});

	describe("resolver caching", () => {
		it("should build one resolver per rojo config path when a cache is shared", ({
			expect,
		}) => {
			expect.assertions(3);

			const createResolver = stubRojoResolver({
				[at("setup.luau")]: ["ReplicatedStorage", "setup"],
			});
			const cache = new Map<string, RojoResolver>();
			const { fileSystem } = createMemoryFileSystem();

			const first = makeResolver(createResolver, { cache, fileSystem });
			const second = makeResolver(createResolver, { cache });

			expect(createResolver).toHaveBeenCalledExactlyOnceWith(ROJO_CONFIG_PATH, fileSystem);
			expect(first("./setup.luau")).toBe("ReplicatedStorage/setup");
			expect(second("./setup.luau")).toBe("ReplicatedStorage/setup");
		});

		it("should build a resolver per call when no cache is given", ({ expect }) => {
			expect.assertions(1);

			const createResolver = stubRojoResolver({});

			makeResolver(createResolver);
			makeResolver(createResolver);

			expect(createResolver).toHaveBeenCalledTimes(2);
		});

		it("should key the cache by rojo config path", ({ expect }) => {
			expect.assertions(1);

			const createResolver = stubRojoResolver({});
			const cache = new Map<string, RojoResolver>();

			makeResolver(createResolver, { cache });
			makeResolver(createResolver, { cache, rojoConfigPath: at("other.project.json") });

			expect(createResolver).toHaveBeenCalledTimes(2);
		});
	});

	describe("native resolver", () => {
		it("should read the project from the given file system by default", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem(
				{
					"default.project.json": JSON.stringify({
						name: "setup",
						tree: {
							$className: "DataModel",
							ReplicatedStorage: { $path: "test-setup.luau" },
						},
					}),
					"test-setup.luau": "return nil",
				},
				CONFIG_DIRECTORY,
			);
			const resolve = createSetupResolver({
				configDirectory: CONFIG_DIRECTORY,
				fileSystem,
				rojoConfigPath: ROJO_CONFIG_PATH,
				tsconfigReader: readingVolume(fileSystem),
			});

			expect(resolve("./test-setup.luau")).toBe("ReplicatedStorage");
		});
	});

	describe(resolveAllSetupFilePaths, () => {
		function setupConfig(overrides: Partial<ResolvedConfig> = {}): ResolvedConfig {
			return { ...createResolvedConfig(), rootDir: CONFIG_DIRECTORY, ...overrides };
		}

		function resolveAll(
			configs: Array<ResolvedConfig>,
			rojoConfigPathOf: (config: ResolvedConfig) => string = () => ROJO_CONFIG_PATH,
		) {
			const factory = vi.fn<typeof createSetupResolver>(() => {
				return (input) => `Resolved/${path.basename(input)}`;
			});
			resolveAllSetupFilePaths({
				configs,
				createSetupResolver: factory,
				readers: createReaders(),
				sourceOf: (config) => {
					return {
						configDirectory: config.rootDir,
						rojoConfigPath: rojoConfigPathOf(config),
					};
				},
			});
			return factory.mock.calls.map(([options]) => {
				return {
					configDirectory: options.configDirectory,
					rojoConfigPath: options.rojoConfigPath,
				};
			});
		}

		it("should hand its readers to every resolver it builds", ({ expect }) => {
			expect.assertions(1);

			const factory = vi.fn<typeof createSetupResolver>(() => (input) => input);
			const readers = createReaders();
			resolveAllSetupFilePaths({
				configs: [setupConfig({ setupFiles: ["./a.luau"] })],
				createSetupResolver: factory,
				readers,
				sourceOf: () => {
					return { configDirectory: CONFIG_DIRECTORY, rojoConfigPath: ROJO_CONFIG_PATH };
				},
			});

			expect(factory).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(readers));
		});

		it("should build no resolver when no config declares setup files", ({ expect }) => {
			expect.assertions(1);

			expect(resolveAll([setupConfig(), setupConfig()])).toStrictEqual([]);
		});

		it("should rewrite both setup lists of every config that declares them", ({ expect }) => {
			expect.assertions(2);

			const empty = setupConfig();
			const before = setupConfig({ setupFiles: ["./a.ts"] });
			const after = setupConfig({ setupFilesAfterEnv: ["./b.ts"] });

			const sources = resolveAll([empty, before, after]);

			expect([empty.setupFiles, before.setupFiles, after.setupFilesAfterEnv]).toStrictEqual([
				undefined,
				["Resolved/a.ts"],
				["Resolved/b.ts"],
			]);
			expect(sources).toStrictEqual([
				{ configDirectory: CONFIG_DIRECTORY, rojoConfigPath: ROJO_CONFIG_PATH },
			]);
		});

		it("should build one resolver per distinct source", ({ expect }) => {
			expect.assertions(1);

			const one = setupConfig({ rojoProject: "one.project.json", setupFiles: ["./a.ts"] });
			const two = setupConfig({
				rojoProject: "two.project.json",
				rootDir: "/other",
				setupFiles: ["./b.ts"],
			});
			const three = setupConfig({
				rojoProject: "one.project.json",
				rootDir: "/other",
				setupFiles: ["./c.ts"],
			});

			expect(resolveAll([one, two, three], (config) => config.rojoProject!)).toStrictEqual([
				{ configDirectory: CONFIG_DIRECTORY, rojoConfigPath: "one.project.json" },
				{ configDirectory: "/other", rojoConfigPath: "two.project.json" },
				{ configDirectory: "/other", rojoConfigPath: "one.project.json" },
			]);
		});
	});
});
