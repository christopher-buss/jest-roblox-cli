import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import type * as childProcess from "node:child_process";
import * as path from "node:path";
import process from "node:process";
import { assert, it as baseIt, describe, vi } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import { warmUp } from "#test/helpers/unit/warm-up.ts";
import { ConfigError } from "../config/errors.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import { runTypecheckAsync } from "./runner.ts";

const LUAU_SPEC = path.resolve("/project/src/a.spec-d.luau");
const LUAU_SOURCE = [
	"--!strict",
	'describe("suite", function()',
	'\tit("passes", function() end)',
	'\tit("fails", function()',
	'\t\tlocal _s = "ü"; local _n: number = "x"',
	"\tend)",
	"end)",
].join("\n");

const CHECKER_HINT = "npm install -D typescript@5, or run without --typecheck/--typecheckOnly.";
const CHECKER_REQUIREMENT =
	"Type tests need 'typescript' 5.6 or later, 'tsrs', or '@typescript/native' 7 or later.";
const TSC_7_MANIFEST = JSON.stringify({ bin: { tsc: "./bin/tsc" }, version: "7.0.2" });

const LISTED_FILES = [
	path.resolve("src/test.spec.ts"),
	path.resolve("src/a.spec-d.ts"),
	path.resolve("src/a.test-d.ts"),
	path.resolve("/project/src/test.spec.ts"),
	path.resolve("/project/src/a.spec-d.ts"),
	path.resolve("/project/src/a.spec.ts"),
	path.resolve("/project/src/b.spec-d.ts"),
].join("\n");

function isListingProgram(commandArguments: Array<string>): boolean {
	return commandArguments.includes("--listFiles");
}

function warmRunner(output: string): ChildProcessRunner {
	const child: childProcess.ChildProcess = fromAny({ kill: () => {}, once: () => child });
	const error = output === "" ? null : Object.assign(new Error("exit 1"), { code: 1 });
	return fromAny({
		execFile: (
			...args: [
				string,
				Array<string>,
				object,
				(error: Error | null, stdout: string, stderr: string) => void,
			]
		) => {
			if (isListingProgram(args[1])) {
				args[3](null, LISTED_FILES, "");
			} else {
				args[3](error, output, "");
			}

			return child;
		},
	});
}

function readWarmFile(filePath: string): string {
	if (filePath.endsWith("package.json")) {
		return TSC_7_MANIFEST;
	}

	return filePath === LUAU_SPEC ? LUAU_SOURCE : "{}";
}

const it = baseIt.extend(
	"warm",
	{ auto: true, scope: "file" },
	warmUp(async () => {
		vi.useFakeTimers();
		vi.useRealTimers();
		await runTypecheckAsync({
			childProcess: warmRunner(""),
			files: ["src/test.spec.ts"],
			fileSystem: fromAny({ readFileSync: readWarmFile }),
			rootDir: "/project",
		});
		await runTypecheckAsync({
			childProcess: warmRunner(`${LUAU_SPEC}:5:38-40: (W0) TypeError: warm\n`),
			files: [LUAU_SPEC],
			fileSystem: fromAny({ readFileSync: readWarmFile }),
			rootDir: "/project",
		});
	}),
);

describe("runner", () => {
	describe(runTypecheckAsync, () => {
		interface TsgoSpawnError extends Error {
			code?: number | string;
			killed?: boolean;
			signal?: string;
		}

		type TsgoCallback = (error: null | TsgoSpawnError, stdout: string, stderr: string) => void;

		interface TsgoInvocation {
			arguments: Array<string>;
			options: { timeout?: number };
		}

		function stubTsgo(respond: (callback: TsgoCallback) => void) {
			let spawnListener: (() => void) | undefined;
			const invocations: Array<TsgoInvocation> = [];
			const kill = vi.fn<() => void>();
			const once = vi.fn<(event: string, listener: () => void) => childProcess.ChildProcess>(
				(event, listener) => {
					if (event === "spawn") {
						spawnListener = listener;
					}

					return child;
				},
			);
			const child: childProcess.ChildProcess = fromAny({ kill, once });
			const listingChild: childProcess.ChildProcess = fromAny({ once: () => listingChild });
			const execFileStub: typeof childProcess.execFile = fromAny(
				(
					...[, commandArguments, options, callback]: [
						string,
						Array<string>,
						{ timeout?: number },
						TsgoCallback,
					]
				) => {
					if (isListingProgram(commandArguments)) {
						callback(null, LISTED_FILES, "");
						return listingChild;
					}

					invocations.push({ arguments: commandArguments, options });
					respond(callback);
					return child;
				},
			);
			const runner: ChildProcessRunner = fromAny({ execFile: execFileStub });
			return {
				childProcess: runner,
				emitSpawn: () => spawnListener?.(),
				invocations,
				kill,
				once,
			};
		}

		function typeErrorExit(): TsgoSpawnError {
			return Object.assign(new Error("tsgo exit 2"), { code: 2 });
		}

		function readingFiles(tsconfigContent: string, testFileContent: string): FileSystem {
			return fromAny({
				readFileSync: (filePath: string) => {
					const fileString = filePath;
					if (fileString.endsWith("package.json")) {
						return JSON.stringify({ bin: { tsc: "./bin/tsc" }, version: "7.0.2" });
					}

					return fileString.endsWith("tsconfig.json") ||
						fileString.endsWith("tsconfig.test.json")
						? tsconfigContent
						: testFileContent;
				},
			});
		}

		type TypecheckOverrides = Partial<Parameters<typeof runTypecheckAsync>[0]>;

		async function compileAsync(
			overrides: TypecheckOverrides = {},
		): Promise<Array<TsgoInvocation>> {
			const { childProcess, invocations } = stubTsgo((callback) => {
				callback(null, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			await runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
				...overrides,
			});
			return invocations;
		}

		async function typecheckWithSourceErrorAsync(
			overrides: TypecheckOverrides = {},
		): ReturnType<typeof runTypecheckAsync> {
			const filePath = "src/test.spec.ts";
			const { childProcess } = stubTsgo((callback) => {
				callback(
					typeErrorExit(),
					"other.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.",
					"",
				);
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			return runTypecheckAsync({
				childProcess,
				files: [filePath],
				fileSystem,
				rootDir: path.dirname(path.resolve(filePath)),
				...overrides,
			});
		}

		it("should pass tsconfig option to tsgo for non-composite project", async ({ expect }) => {
			expect.assertions(4);

			const { childProcess, invocations } = stubTsgo((callback) => {
				callback(null, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			const result = await runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
				tsconfig: "tsconfig.test.json",
			});

			expect(result.success).toBeTrue();

			const [tsgoScript, ...callArgs] = invocations[0]!.arguments;

			expect(posixPath(tsgoScript!)).toEndWith("/bin/tsc");
			expect(callArgs).toStrictEqual([
				"--noEmit",
				"--noCheck",
				"false",
				"--pretty",
				"false",
				"-p",
				path.resolve("/project", "tsconfig.test.json"),
			]);
			expect(invocations[0]!.options).toStrictEqual({
				cwd: "/project",
				encoding: "utf-8",
				maxBuffer: Infinity,
				timeout: 300_000,
				windowsHide: true,
			});
		});

		it("should use --noEmit for non-composite projects", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, invocations } = stubTsgo((callback) => {
				callback(null, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			const result = await runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
			});

			const callArgs = invocations[0]!.arguments;

			expect(result.success).toBeTrue();
			expect(callArgs).toContain("--noEmit");
		});

		it("should use --build --emitDeclarationOnly for composite projects", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { childProcess, invocations } = stubTsgo((callback) => {
				callback(null, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: { composite: true } }),
				'it("should pass", () => {});',
			);

			const result = await runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
			});

			const [, ...callArgs] = invocations[0]!.arguments;

			expect(result.success).toBeTrue();
			expect(callArgs).toStrictEqual([
				"--build",
				"--emitDeclarationOnly",
				"--noCheck",
				"false",
				"--pretty",
				"false",
			]);
		});

		it("should pass tsconfig as positional arg for composite --build", async ({ expect }) => {
			expect.assertions(1);

			const { childProcess, invocations } = stubTsgo((callback) => {
				callback(null, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: { composite: true } }),
				'it("should pass", () => {});',
			);

			await runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
				tsconfig: "tsconfig.test.json",
			});

			const [, ...callArgs] = invocations[0]!.arguments;

			expect(callArgs).toStrictEqual([
				"--build",
				"--emitDeclarationOnly",
				"--noCheck",
				"false",
				"--pretty",
				"false",
				path.resolve("/project", "tsconfig.test.json"),
			]);
		});

		it("should store testFilePath as relative to rootDir", async ({ expect }) => {
			expect.assertions(1);

			const { childProcess } = stubTsgo((callback) => {
				callback(null, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			const result = await runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
			});

			expect(result.testResults[0]!.testFilePath).toBe(
				posixPath(path.relative("/project", path.resolve("src/test.spec.ts"))),
			);
		});

		it("should bound the tsgo compile with the default run timeout", async ({ expect }) => {
			expect.assertions(1);

			const invocations = await compileAsync();

			expect(invocations[0]!.options.timeout).toBe(300_000);
		});

		it("should bound the tsgo compile with a custom run timeout", async ({ expect }) => {
			expect.assertions(1);

			const invocations = await compileAsync({ timeout: 250 });

			expect(invocations[0]!.options.timeout).toBe(250);
		});

		it("should throw when the tsgo compile exceeds the run timeout", async ({ expect }) => {
			expect.assertions(1);

			const { childProcess } = stubTsgo((callback) => {
				callback(
					Object.assign(new Error("killed"), { killed: true, signal: "SIGTERM" }),
					"",
					"",
				);
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			await expect(
				runTypecheckAsync({
					childProcess,
					files: ["src/test.spec.ts"],
					fileSystem,
					rootDir: "/project",
					timeout: 250,
				}),
			).rejects.toThrow(/timed out after 250ms \(timeout\)/);
		});

		it("should throw and kill tsgo when it does not launch within spawnTimeout", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			vi.useFakeTimers();
			onTestFinished(() => {
				vi.useRealTimers();
			});
			let captured: TsgoCallback | undefined;
			const { childProcess, kill } = stubTsgo((callback) => {
				captured = callback;
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			const rejection = expect(
				runTypecheckAsync({
					childProcess,
					files: ["src/test.spec.ts"],
					fileSystem,
					rootDir: "/project",
					spawnTimeout: 1,
				}),
			).rejects.toThrow(/spawn timed out after 1ms \(spawnTimeout\)/);
			await vi.advanceTimersByTimeAsync(1);
			await rejection;

			expect(kill).toHaveBeenCalledExactlyOnceWith();

			expect(() => {
				captured!(Object.assign(new Error("killed"), { killed: true }), "", "");
			}).not.toThrow();
		});

		it("should clear the launch timer once tsgo spawns", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, emitSpawn, kill } = stubTsgo((callback) => {
				queueMicrotask(() => {
					callback(null, "", "");
				});
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			const promise = runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
				spawnTimeout: 10_000,
			});
			emitSpawn();

			const result = await promise;

			expect(result.success).toBeTrue();
			expect(kill).not.toHaveBeenCalled();
		});

		it("should cancel the launch deadline when execution completes before spawn", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			vi.useFakeTimers();
			onTestFinished(() => {
				vi.useRealTimers();
			});
			let completed: TsgoCallback | undefined;
			const { childProcess, kill } = stubTsgo((callback) => {
				completed = callback;
			});
			const manifestPath = "/tsgo/package.json";
			const { fileSystem } = createMemoryFileSystem({
				"/project/src/test.spec.ts": 'it("passes", () => {});',
				"/project/tsconfig.json": "{}",
				[manifestPath]: JSON.stringify({ bin: { tsc: "./bin/tsc" }, version: "7.0.2" }),
			});
			const pending = runTypecheckAsync({
				childProcess,
				files: ["/project/src/test.spec.ts"],
				fileSystem,
				resolveModule: () => manifestPath,
				rootDir: "/project",
				spawnTimeout: 5,
			});
			assert(completed !== undefined);
			completed(null, "", "");

			await pending;

			expect(vi.getTimerCount()).toBe(0);

			await vi.advanceTimersByTimeAsync(10);

			expect(kill).not.toHaveBeenCalled();
		});

		it("should register the spawn listener and keep a launched process alive past its launch deadline", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			vi.useFakeTimers();
			onTestFinished(() => {
				vi.useRealTimers();
			});

			let captured: TsgoCallback | undefined;
			const { childProcess, emitSpawn, kill, once } = stubTsgo((callback) => {
				captured = callback;
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			const guarded = runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
				spawnTimeout: 5,
			}).catch((err) => err);
			emitSpawn();
			await vi.advanceTimersByTimeAsync(10);

			expect(once).toHaveBeenCalledExactlyOnceWith("spawn", expect.any(Function));
			expect(kill).not.toHaveBeenCalled();

			captured!(null, "", "");
			const result = await guarded;

			expect(result).toMatchObject({ success: true });
		});

		it("should not arm the launch timer after a synchronous completion", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(1);

			vi.useFakeTimers();
			onTestFinished(() => {
				vi.useRealTimers();
			});

			const { childProcess, kill } = stubTsgo((callback) => {
				callback(null, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			await runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
				spawnTimeout: 5,
			});
			await vi.advanceTimersByTimeAsync(10);

			expect(kill).not.toHaveBeenCalled();
		});

		it("should rethrow when the tsgo spawn fails to start", async ({ expect }) => {
			expect.assertions(2);

			const spawnFailure = Object.assign(new Error("spawn failed"), { code: "ENOENT" });
			const { childProcess } = stubTsgo((callback) => {
				callback(spawnFailure, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("should pass", () => {});',
			);

			const error = await runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem,
				rootDir: "/project",
			}).catch((err) => err);

			expect(error).toBeInstanceOf(Error);
			expect(error).toMatchObject({ cause: spawnFailure });
		});

		it("should name the usable checkers when none is installed", async ({ expect }) => {
			expect.assertions(1);

			function resolveModule(): string {
				throw Object.assign(new Error("Cannot find module"), { code: "MODULE_NOT_FOUND" });
			}

			const error = await runTypecheckAsync({
				files: ["src/test.spec.ts"],
				resolveModule,
				rootDir: "/project",
			}).catch((err) => err);

			assert(error instanceof ConfigError, "expected a ConfigError");

			expect({ hint: error.hint, message: error.message }).toStrictEqual({
				hint: CHECKER_HINT,
				message: `${CHECKER_REQUIREMENT} No usable one is installed.`,
			});
		});

		function resolvingManifests(
			manifests: Record<string, string>,
		): (specifier: string) => string {
			return (specifier) => {
				const manifest = manifests[specifier];
				if (manifest === undefined) {
					throw Object.assign(new Error("Cannot find module"), {
						code: "MODULE_NOT_FOUND",
					});
				}

				return manifest;
			};
		}

		function installing(packages: Record<string, { bin?: string; version: string }>) {
			const manifests: Record<string, string> = {};
			const files: Record<string, string> = {
				"/project/src/test.spec.ts": 'it("passes", () => {});',
				"/project/tsconfig.json": "{}",
			};
			for (const [name, { bin = "tsc", version }] of Object.entries(packages)) {
				const manifestPath = `/modules/${name}/package.json`;
				manifests[`${name}/package.json`] = manifestPath;
				files[manifestPath] = JSON.stringify({ bin: { [bin]: `./bin/${bin}` }, version });
			}

			const { fileSystem } = createMemoryFileSystem(files);
			return {
				files: ["/project/src/test.spec.ts"],
				fileSystem,
				resolveModule: resolvingManifests(manifests),
				rootDir: "/project",
			};
		}

		it.for(["5.6.0", "5.6.3", "5.9.3", "5.10.0", "6.0.3", "7.1.0-dev.20260924.1", "7.1.1-rc"])(
			"should run 'typescript' %s",
			async (version, { expect }) => {
				expect.assertions(1);

				const invocations = await compileAsync(installing({ typescript: { version } }));

				expect(posixPath(invocations[0]!.arguments[0]!)).toBe(
					"/modules/typescript/bin/tsc",
				);
			},
		);

		it.for([
			{
				installed: {
					"@typescript/native": { version: "7.0.2" },
					"typescript": { version: "5.9.3" },
				},
				script: "/modules/@typescript/native/bin/tsc",
			},
			{
				installed: {
					"@typescript/native": { version: "7.0.2" },
					"typescript": { version: "5.5.3" },
				},
				script: "/modules/@typescript/native/bin/tsc",
			},
			{
				installed: {
					tsrs: { bin: "tsrs", version: "0.25.0-ts7.1.0-beta" },
					typescript: { version: "4.9.5" },
				},
				script: "/modules/tsrs/bin/tsrs",
			},
			{
				installed: {
					"@typescript/native": { version: "6.0.3" },
					"typescript": { version: "5.9.3" },
				},
				script: "/modules/typescript/bin/tsc",
			},
		])(
			"should run $script when $installed is installed",
			async ({ installed, script }, { expect }) => {
				expect.assertions(1);

				const invocations = await compileAsync(installing(installed));

				expect(posixPath(invocations[0]!.arguments[0]!)).toBe(script);
			},
		);

		it.for([
			{
				findings: "Found 'typescript' 5.5.3, but it must be 5.6.0 or later.",
				installed: { typescript: { version: "5.5.3" } },
			},
			{
				findings: "Found 'typescript' 4.9.5, but it must be 5.6.0 or later.",
				installed: { typescript: { version: "4.9.5" } },
			},
			{
				findings: "Found '@typescript/native' 6.0.3, but it must be 7.0.0 or later.",
				installed: { "@typescript/native": { version: "6.0.3" } },
			},
			{
				findings:
					"Found '@typescript/native' 6.0.3, but it must be 7.0.0 or later. Found 'typescript' 5.5.3, but it must be 5.6.0 or later.",
				installed: {
					"@typescript/native": { version: "6.0.3" },
					"typescript": { version: "5.5.3" },
				},
			},
		])("should refuse $installed", async ({ findings, installed }, { expect }) => {
			expect.assertions(2);

			const error = await runTypecheckAsync(installing(installed)).catch((err) => err);

			assert(error instanceof ConfigError, "expected a ConfigError");

			expect(error.message).toBe(`${CHECKER_REQUIREMENT} ${findings}`);
			expect(error.hint).toBe(CHECKER_HINT);
		});

		it("should rethrow a resolution failure that is not a missing module", async ({
			expect,
		}) => {
			expect.assertions(1);

			function resolveModule(): string {
				throw Object.assign(new Error("permission denied"), { code: "EACCES" });
			}

			await expect(
				runTypecheckAsync({
					files: ["src/test.spec.ts"],
					resolveModule,
					rootDir: "/project",
				}),
			).rejects.toThrow("permission denied");
		});

		it("should parse tsgo diagnostics from stdout on a non-zero exit", async ({ expect }) => {
			expect.assertions(1);

			const filePath = "src/test.spec.ts";
			const resolvedFile = path.resolve(filePath);
			const rootDirectory = path.dirname(resolvedFile);
			const relativePath = path.relative(rootDirectory, resolvedFile);

			const { childProcess } = stubTsgo((callback) => {
				callback(
					typeErrorExit(),
					`${relativePath}(1,7): error TS2322: Type 'string' is not assignable to type 'number'.`,
					"",
				);
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'const x: number = "bad";\nit("should fail", () => {});',
			);

			const result = await runTypecheckAsync({
				childProcess,
				files: [filePath],
				fileSystem,
				rootDir: rootDirectory,
			});

			expect(result.numFailedTests).toBePositive();
		});

		it("should fall back to stderr diagnostics when stdout is empty", async ({ expect }) => {
			expect.assertions(1);

			const filePath = "src/test.spec.ts";
			const resolvedFile = path.resolve(filePath);
			const rootDirectory = path.dirname(resolvedFile);
			const relativePath = path.relative(rootDirectory, resolvedFile);

			const { childProcess } = stubTsgo((callback) => {
				callback(
					typeErrorExit(),
					"",
					`${relativePath}(1,7): error TS2322: Type 'string' is not assignable to type 'number'.`,
				);
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'const x: number = "bad";\nit("should fail", () => {});',
			);

			const result = await runTypecheckAsync({
				childProcess,
				files: [filePath],
				fileSystem,
				rootDir: rootDirectory,
			});

			expect(result.numFailedTests).toBePositive();
		});

		async function typecheckFailedExitAsync(
			{ stderr, stdout }: { stderr: string; stdout: string },
			overrides: TypecheckOverrides = {},
		): ReturnType<typeof runTypecheckAsync> {
			const { childProcess } = stubTsgo((callback) => {
				callback(typeErrorExit(), stdout, stderr);
			});

			return runTypecheckAsync({
				childProcess,
				files: ["src/test.spec.ts"],
				fileSystem: readingFiles("{}", 'it("should pass", () => {});'),
				rootDir: "/project",
				...overrides,
			});
		}

		it.for([
			["", "", ""],
			["", "panic: out of memory\n", "\npanic: out of memory"],
			["Starting\n", "", "\nStarting"],
			["Starting\n", "panic: out of memory\n", "\nStarting\npanic: out of memory"],
			["error TS: no code", "", "\nerror TS: no code"],
			[
				"panic: while reporting error TS2322: x",
				"",
				"\npanic: while reporting error TS2322: x",
			],
			["src/a.ts: error TS1000: no position", "", "\nsrc/a.ts: error TS1000: no position"],
		] as const)(
			"should reject a failed exit with no diagnostic for stdout %j and stderr %j",
			async ([stdout, stderr, shown], { expect }) => {
				expect.assertions(1);

				await expect(typecheckFailedExitAsync({ stderr, stdout })).rejects.toThrow(
					new Error(
						`The TypeScript checker exited with code 2 and no diagnostic for tsconfig.json.${shown}`,
					),
				);
			},
		);

		it("should name the custom tsconfig when a failed exit has no diagnostic", async ({
			expect,
		}) => {
			expect.assertions(1);

			await expect(
				typecheckFailedExitAsync(
					{ stderr: "", stdout: "" },
					{ ignoreSourceErrors: true, tsconfig: "tsconfig.test.json" },
				),
			).rejects.toThrow(
				new Error(
					"The TypeScript checker exited with code 2 and no diagnostic for tsconfig.test.json.",
				),
			);
		});

		it("should surface tsgo errors in non-test source files by default", async ({ expect }) => {
			expect.assertions(2);

			const result = await typecheckWithSourceErrorAsync();

			const sourceResult = result.testResults.find(
				(file) => file.testFilePath === "other.ts",
			);

			expect(result.success).toBeFalse();
			expect(sourceResult).toBeDefined();
		});

		it("should suppress non-test source file errors when ignoreSourceErrors is true", async ({
			expect,
		}) => {
			expect.assertions(1);

			const result = await typecheckWithSourceErrorAsync({ ignoreSourceErrors: true });

			expect(result.success).toBeTrue();
		});

		async function typecheckWithConfigErrorsAsync(
			overrides: TypecheckOverrides,
		): Promise<Array<[string, Array<string>]>> {
			const { childProcess } = stubTsgo((callback) => {
				callback(
					typeErrorExit(),
					[
						"error TS18003: No inputs were found.",
						"  Check 'include'.",
						"base/shared.json(1,60): error TS5108: Option has been removed.",
						"src/source.ts(1,7): error TS2322: Bad source.",
						"src/globals.d.ts(1,7): error TS2304: Bad declaration.",
					].join("\n"),
					"",
				);
			});
			const { testResults } = await runTypecheckAsync({
				childProcess,
				files: ["/project/src/a.spec-d.ts"],
				fileSystem: readingFiles("{}", 'it("passes", () => {});'),
				rootDir: "/project",
				...overrides,
			});
			return testResults
				.filter(({ numFailingTests }) => numFailingTests > 0)
				.map((file) => [
					file.testFilePath,
					file.testResults.flatMap(({ failureMessages }) => failureMessages),
				]);
		}

		it.for([
			[undefined, "tsconfig.json"],
			["configs/tsconfig.test.json", "configs/tsconfig.test.json"],
			[path.resolve("/project/configs/tsconfig.test.json"), "configs/tsconfig.test.json"],
		] as const)(
			"should report only config errors with tsconfig %s when ignoreSourceErrors is true",
			async ([tsconfig, reportedPath], { expect }) => {
				expect.assertions(1);

				await expect(
					typecheckWithConfigErrorsAsync({ ignoreSourceErrors: true, tsconfig }),
				).resolves.toStrictEqual([
					[reportedPath, ["TS18003: No inputs were found.\n  Check 'include'."]],
					["base/shared.json", ["TS5108: Option has been removed."]],
				]);
			},
		);

		it("should report config errors beside source errors by default", async ({ expect }) => {
			expect.assertions(1);

			await expect(typecheckWithConfigErrorsAsync({})).resolves.toStrictEqual([
				["tsconfig.json", ["TS18003: No inputs were found.\n  Check 'include'."]],
				["base/shared.json", ["TS5108: Option has been removed."]],
				["src/source.ts", ["TS2322: Bad source."]],
				["src/globals.d.ts", ["TS2304: Bad declaration."]],
			]);
		});

		it.for(["a.spec-d.ts", "a.test-d.ts"])(
			"should check %s with tsgo and report its diagnostic",
			async (fileName, { expect }) => {
				expect.assertions(2);

				const resolvedFile = path.resolve("src", fileName);
				const { childProcess } = stubTsgo((callback) => {
					callback(typeErrorExit(), `${fileName}(1,7): error TS2345: Bad argument.`, "");
				});
				const fileSystem = readingFiles(
					JSON.stringify({ compilerOptions: {} }),
					'const x: number = "bad";',
				);

				const result = await runTypecheckAsync({
					childProcess,
					files: [path.join("src", fileName)],
					fileSystem,
					rootDir: path.dirname(resolvedFile),
				});

				expect(result.success).toBeFalse();
				expect(result.testResults[0]!.testResults[0]!.failureMessages[0]).toContain(
					"TS2345: Bad argument.",
				);
			},
		);

		it("should check a file no checker claims with tsgo", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, invocations } = stubTsgo((callback) => {
				callback(null, "", "");
			});
			const fileSystem = readingFiles(
				JSON.stringify({ compilerOptions: {} }),
				'it("passes", () => {});',
			);

			const result = await runTypecheckAsync({
				childProcess,
				files: ["/project/src/a.spec.ts"],
				fileSystem,
				rootDir: "/project",
			});

			expect(invocations).toHaveLength(1);
			expect(result.testResults[0]!.testFilePath).toBe("src/a.spec.ts");
		});

		it("should run tsgo once when given no files", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, invocations } = stubTsgo((callback) => {
				callback(typeErrorExit(), "src/source.ts(1,7): error TS2322: Bad source.", "");
			});
			const fileSystem = readingFiles(JSON.stringify({ compilerOptions: {} }), "");

			const result = await runTypecheckAsync({
				childProcess,
				files: [],
				fileSystem,
				rootDir: "/project",
			});

			expect(invocations).toHaveLength(1);
			expect(result.testResults[0]!.testResults[0]!.title).toBe("<source type error>");
		});
	});

	describe("runTypecheckAsync with Luau Type Tests", () => {
		type Callback = (error: Error | null, stdout: string, stderr: string) => void;

		function exitOne(): Error {
			return Object.assign(new Error("exit 1"), { code: 1 });
		}

		function runnerByCommand(outputs: { luau: string; node?: string; silentExit?: Error }) {
			const commands: Array<string> = [];
			const child: childProcess.ChildProcess = fromAny({
				kill: vi.fn<() => void>(),
				once: vi.fn<() => void>(),
			});
			const execFile: typeof childProcess.execFile = fromAny(
				(...[command, args, , callback]: [string, Array<string>, object, Callback]) => {
					if (isListingProgram(args)) {
						callback(null, LISTED_FILES, "");
						return child;
					}

					commands.push([command, ...args].join(" "));
					const output = command === process.execPath ? outputs.node : outputs.luau;
					callback(
						output === undefined || output === ""
							? (outputs.silentExit ?? null)
							: exitOne(),
						output ?? "",
						"",
					);
					return child;
				},
			);
			const runner: ChildProcessRunner = fromAny({ execFile });
			return { childProcess: runner, commands };
		}

		function luauFiles(files: Record<string, string>): FileSystem {
			return fromAny({
				readFileSync: (filePath: string) => {
					if (filePath.endsWith("package.json")) {
						return TSC_7_MANIFEST;
					}

					return files[filePath] ?? "{}";
				},
			});
		}

		it("should attribute a lute diagnostic in byte columns to its it", async ({ expect }) => {
			expect.assertions(3);

			const { childProcess, commands } = runnerByCommand({
				luau: `${LUAU_SPEC}:5:38-40: (W0) TypeError: Expected this to be 'number', but got 'string'\n`,
			});

			const result = await runTypecheckAsync({
				childProcess,
				files: [LUAU_SPEC],
				fileSystem: luauFiles({ [LUAU_SPEC]: LUAU_SOURCE }),
				rootDir: "/project",
			});

			const cases = result.testResults[0]!.testResults;

			expect(commands).toHaveLength(1);
			expect(cases.map(({ status, title }) => [title, status])).toStrictEqual([
				["passes", "passed"],
				["fails", "failed"],
			]);
			expect(cases[1]!.failureMessages).toStrictEqual([
				"TypeError: Expected this to be 'number', but got 'string'",
			]);
		});

		it("should pass when lute exits non-zero with no output", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess } = runnerByCommand({ luau: "", silentExit: exitOne() });

			const result = await runTypecheckAsync({
				childProcess,
				files: [LUAU_SPEC],
				fileSystem: luauFiles({ [LUAU_SPEC]: LUAU_SOURCE }),
				rootDir: "/project",
			});

			expect(result.success).toBeTrue();
			expect(
				result.testResults[0]!.testResults.map(({ status, title }) => [title, status]),
			).toStrictEqual([
				["passes", "passed"],
				["fails", "passed"],
			]);
		});

		it("should fail the file when the spec lacks --!strict", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess } = runnerByCommand({ luau: "" });

			const result = await runTypecheckAsync({
				childProcess,
				files: [LUAU_SPEC],
				fileSystem: luauFiles({
					[LUAU_SPEC]: LUAU_SOURCE.replace("--!strict", "--!nonstrict"),
				}),
				rootDir: "/project",
			});

			const [fileCase] = result.testResults[0]!.testResults;

			expect(fileCase!.title).toBe("<file-level type error>");
			expect(fileCase!.failureMessages[0]).toContain("--!strict");
		});

		it("should replace lute diagnostics with the parser message when the spec does not parse", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { childProcess } = runnerByCommand({
				luau: `${LUAU_SPEC}:2:1-3: (W0) SyntaxError: Expected identifier\n`,
			});

			const result = await runTypecheckAsync({
				childProcess,
				files: [LUAU_SPEC],
				fileSystem: luauFiles({ [LUAU_SPEC]: "--!strict\nlocal x = " }),
				rootDir: "/project",
			});

			expect(result.testResults[0]!.testResults[0]!.failureMessages).toStrictEqual([
				expect.stringMatching(/^SyntaxError: /),
			]);
		});

		it("should merge diagnostics two checkers report against the same file", async ({
			expect,
		}) => {
			expect.assertions(2);

			const tsSpec = path.resolve("/project/src/b.spec-d.ts");
			const shared = path.resolve("/project/src/shared.luau");
			const { childProcess, commands } = runnerByCommand({
				luau: `${shared}:1:1-2: (W0) TypeError: From lute\n`,
				node: "src/shared.luau(1,1): error TS1000: From tsgo.",
			});

			const result = await runTypecheckAsync({
				childProcess,
				files: [LUAU_SPEC, tsSpec],
				fileSystem: luauFiles({
					[LUAU_SPEC]: LUAU_SOURCE,
					[tsSpec]: 'it("passes", () => {});',
				}),
				rootDir: "/project",
			});

			const sourceResult = result.testResults.find(
				({ testFilePath }) => testFilePath === "src/shared.luau",
			);

			expect(commands).toHaveLength(2);
			expect(sourceResult!.testResults[0]!.failureMessages).toStrictEqual([
				"TypeError: From lute",
				"TS1000: From tsgo.",
			]);
		});
	});
});
