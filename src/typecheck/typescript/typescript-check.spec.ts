import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import type * as childProcess from "node:child_process";
import * as path from "node:path";
import { assert, it as baseIt, describe } from "vitest";

import { warmUp } from "#test/helpers/unit/warm-up.ts";
import { ConfigError } from "../../config/errors.ts";
import { checkTypeScriptAsync } from "./typescript-check.ts";

interface CompilerRun {
	exitCode?: number;
	stderr?: string;
	stdout?: string;
}

interface CheckInput {
	check?: CompilerRun;
	files?: Array<string>;
	ignoreSourceErrors?: boolean;
	listings?: Record<string, CompilerRun>;
	tsconfig?: string;
	tsconfigs?: Record<string, object>;
}

type Callback = (error: Error | null, stdout: string, stderr: string) => void;

const DEFAULT_PROJECT = "(default)";
const SPEC = "/project/src/a.spec-d.ts";
const SOURCE_ERROR = "src/bad.ts(1,7): error TS2322: Bad source.";
const SYNTAX_ERROR = "src/bad.ts(1,14): error TS1134: Variable declaration expected.";

const REFERENCED_TSCONFIGS = {
	"/project/app/tsconfig.json": {
		compilerOptions: { composite: true },
		references: [{ path: "../lib" }, { path: "../shared/tsconfig.lib.json" }],
	},
	"/project/lib/tsconfig.json": { references: [{ path: "../shared/tsconfig.lib.json" }] },
	"/project/shared/tsconfig.lib.json": {},
};
const APP_PROJECT = "app/tsconfig.json";
const LIB_PROJECT = "lib/tsconfig.json";
const SHARED_PROJECT = "shared/tsconfig.lib.json";

function listing(...lines: Array<string>): string {
	return lines.map((line) => (line.startsWith("/") ? path.resolve(line) : line)).join("\n");
}

function projectOf(commandArguments: Array<string>): string {
	const flagIndex = commandArguments.indexOf("-p");
	return flagIndex === -1
		? DEFAULT_PROJECT
		: path.relative("/project", commandArguments[flagIndex + 1]!).replaceAll("\\", "/");
}

function createCheck({
	check = {},
	files = [SPEC],
	listings = {},
	tsconfigs = { "/project/tsconfig.json": {} },
	...options
}: CheckInput) {
	const listed: Array<string> = [];
	const listArguments: Array<Array<string>> = [];
	const child: childProcess.ChildProcess = fromAny({ once: () => child });
	const execFile: typeof childProcess.execFile = fromAny(
		(...[, commandArguments, , callback]: [string, Array<string>, object, Callback]) => {
			let run: CompilerRun | undefined = check;
			if (commandArguments.includes("--listFiles")) {
				const project = projectOf(commandArguments);
				listed.push(project);
				listArguments.push(commandArguments.slice(1));
				run = listings[project];
				assert(run !== undefined, `no listing for ${project}`);
			}

			const { exitCode = 0, stderr = "", stdout = "" } = run;
			const error =
				exitCode === 0 ? null : Object.assign(new Error("exit"), { code: exitCode });
			callback(error, stdout, stderr);
			return child;
		},
	);
	const { fileSystem } = createMemoryFileSystem({
		"/typescript/package.json": JSON.stringify({
			bin: { tsc: "./bin/tsc", tsrs: "./bin/tsrs" },
			version: "7.0.2",
		}),
		...Object.fromEntries(
			Object.entries(tsconfigs).map(([file, content]) => [file, JSON.stringify(content)]),
		),
	});
	return {
		listArguments,
		listed,
		run: async () => {
			return checkTypeScriptAsync({
				childProcess: fromAny({ execFile }),
				files,
				fileSystem,
				resolveModule: () => "/typescript/package.json",
				rootDir: "/project",
				runTimeout: 1000,
				spawnTimeout: 1000,
				...options,
			});
		},
	};
}

async function readStoppedAsync(input: CheckInput): Promise<Array<[string, boolean]>> {
	const diagnostics = await createCheck(input).run();
	return Array.from(diagnostics, ([file, errors]) => {
		return [file, errors.every((error) => error.stopsCheck === true)];
	});
}

const it = baseIt.extend(
	"warm",
	{ auto: true, scope: "file" },
	warmUp(async () => {
		await createCheck({ listings: { [DEFAULT_PROJECT]: { stdout: listing(SPEC) } } }).run();
	}),
);

describe("typescript-check", () => {
	describe(checkTypeScriptAsync, () => {
		it("should list the program without a check and without build state", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { listArguments, run } = createCheck({
				listings: { "tsconfig.test.json": { stdout: listing(SPEC) } },
				tsconfig: "tsconfig.test.json",
				tsconfigs: { "/project/tsconfig.test.json": {} },
			});
			await run();

			expect(listArguments).toStrictEqual([
				[
					"--noEmit",
					"--noCheck",
					"--composite",
					"false",
					"--incremental",
					"false",
					"--pretty",
					"false",
					"--listFiles",
					"-p",
					path.resolve("/project/tsconfig.test.json"),
				],
			]);
		});

		it("should let the compiler find the default tsconfig", async ({ expect }) => {
			expect.assertions(2);

			const { listArguments, listed, run } = createCheck({
				listings: { [DEFAULT_PROJECT]: { stdout: listing(SPEC) } },
			});
			await run();

			expect(listed).toStrictEqual([DEFAULT_PROJECT]);
			expect(listArguments[0]!.at(-1)).toBe("--listFiles");
		});

		it("should reject and name each type test that the tsconfig omits", async ({ expect }) => {
			expect.assertions(2);

			const { run } = createCheck({
				files: [SPEC, "/project/src/b.spec-d.ts", "/project/src/c.spec-d.ts"],
				listings: { "tsconfig.test.json": { stdout: listing("/project/src/b.spec-d.ts") } },
				tsconfig: "tsconfig.test.json",
				tsconfigs: { "/project/tsconfig.test.json": {} },
			});
			const error = await run().catch((err) => err);

			assert(error instanceof ConfigError, "expected a ConfigError");

			expect(error.message).toBe(
				"tsconfig.test.json does not include these Type Test files, so they were not checked:\n  src/a.spec-d.ts\n  src/c.spec-d.ts",
			);
			expect(error.hint).toBe(
				'Add them to "include" in the tsconfig, or set test.typecheck.tsconfig to one that has them.',
			);
		});

		it("should name the default tsconfig when it omits a type test", async ({ expect }) => {
			expect.assertions(1);

			const { run } = createCheck({ listings: { [DEFAULT_PROJECT]: {} } });

			await expect(run()).rejects.toThrow(/^tsconfig\.json does not include/);
		});

		it("should read a listing with Windows line ends", async ({ expect }) => {
			expect.assertions(1);

			const { run } = createCheck({
				listings: {
					[DEFAULT_PROJECT]: {
						stdout: `${path.resolve(SPEC)}\r\n${path.resolve("/b.ts")}\r\n`,
					},
				},
			});

			await expect(run()).resolves.toStrictEqual(new Map());
		});

		it("should mark a hidden source error that stopped the type check", async ({ expect }) => {
			expect.assertions(1);

			await expect(
				readStoppedAsync({
					check: { exitCode: 2, stdout: SYNTAX_ERROR },
					ignoreSourceErrors: true,
					listings: {
						[DEFAULT_PROJECT]: {
							exitCode: 2,
							stdout: listing(SYNTAX_ERROR, SPEC, "/project/src/bad.ts"),
						},
					},
				}),
			).resolves.toStrictEqual([["src/bad.ts", true]]);
		});

		it("should not mark a hidden source error that let the type check run", async ({
			expect,
		}) => {
			expect.assertions(1);

			await expect(
				readStoppedAsync({
					check: { exitCode: 2, stdout: SOURCE_ERROR },
					ignoreSourceErrors: true,
					listings: {
						[DEFAULT_PROJECT]: { stdout: listing(SPEC, "/project/src/bad.ts") },
					},
				}),
			).resolves.toStrictEqual([["src/bad.ts", false]]);
		});

		it("should not list the program when a tsconfig error already fails the run", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { listed, run } = createCheck({
				check: { exitCode: 2, stdout: `${SOURCE_ERROR}\nerror TS5058: No such path.` },
			});
			const diagnostics = await run();

			expect([...diagnostics.keys()]).toStrictEqual(["src/bad.ts", "tsconfig.json"]);
			expect(listed).toStrictEqual([]);
		});

		it.for([
			[undefined, []],
			[true, [DEFAULT_PROJECT]],
		] as const)(
			"should list the program for source errors only when it hides them (%s)",
			async ([ignoreSourceErrors, projects], { expect }) => {
				expect.assertions(1);

				const { listed, run } = createCheck({
					check: { exitCode: 2, stdout: SOURCE_ERROR },
					files: [],
					listings: { [DEFAULT_PROJECT]: { stdout: listing("/project/src/bad.ts") } },
					...(ignoreSourceErrors === undefined ? {} : { ignoreSourceErrors }),
				});
				await run();

				expect(listed).toStrictEqual(projects);
			},
		);

		it.for([
			["tsconfig.json", undefined, DEFAULT_PROJECT],
			[
				path.resolve("/project/tsconfig.test.json"),
				"tsconfig.test.json",
				"tsconfig.test.json",
			],
		] as const)(
			"should reject when the listing of %s fails with no file",
			async ([name, tsconfig, project], { expect }) => {
				expect.assertions(1);

				const { run } = createCheck({
					listings: { [project]: { exitCode: 3, stderr: "panic: out of memory" } },
					...(tsconfig === undefined ? {} : { tsconfig }),
				});

				await expect(run()).rejects.toThrow(
					new Error(
						`The TypeScript checker exited with code 3 and no diagnostic for ${name}.\npanic: out of memory`,
					),
				);
			},
		);
	});

	describe("checkTypeScriptAsync with project references", () => {
		it("should find a type test in a referenced project", async ({ expect }) => {
			expect.assertions(1);

			const { listed, run } = createCheck({
				listings: {
					[APP_PROJECT]: {},
					[LIB_PROJECT]: {},
					[SHARED_PROJECT]: { stdout: listing(SPEC) },
				},
				tsconfig: APP_PROJECT,
				tsconfigs: REFERENCED_TSCONFIGS,
			});
			await run();

			expect(listed).toStrictEqual([APP_PROJECT, LIB_PROJECT, SHARED_PROJECT]);
		});

		it("should stop at the project that has the last type test", async ({ expect }) => {
			expect.assertions(1);

			const { listed, run } = createCheck({
				listings: { [APP_PROJECT]: { stdout: listing(SPEC) } },
				tsconfig: APP_PROJECT,
				tsconfigs: REFERENCED_TSCONFIGS,
			});
			await run();

			expect(listed).toStrictEqual([APP_PROJECT]);
		});

		it("should list each project one time before it rejects an omitted type test", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { listed, run } = createCheck({
				listings: { [APP_PROJECT]: {}, [LIB_PROJECT]: {}, [SHARED_PROJECT]: {} },
				tsconfig: APP_PROJECT,
				tsconfigs: REFERENCED_TSCONFIGS,
			});

			await expect(run()).rejects.toThrow("src/a.spec-d.ts");
			expect(listed).toStrictEqual([APP_PROJECT, LIB_PROJECT, SHARED_PROJECT]);
		});

		it("should follow references from the default tsconfig", async ({ expect }) => {
			expect.assertions(1);

			const { listed, run } = createCheck({
				listings: { [DEFAULT_PROJECT]: {}, [LIB_PROJECT]: { stdout: listing(SPEC) } },
				tsconfigs: {
					"/project/tsconfig.json": {
						compilerOptions: { composite: true },
						references: [{ path: "./lib" }],
					},
				},
			});
			await run();

			expect(listed).toStrictEqual([DEFAULT_PROJECT, LIB_PROJECT]);
		});

		it("should not follow references that a check without --build does not compile", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { listed, run } = createCheck({
				listings: { [DEFAULT_PROJECT]: {} },
				tsconfigs: {
					"/project/tsconfig.json": { files: [], references: [{ path: "./lib" }] },
				},
			});

			await expect(run()).rejects.toThrow("src/a.spec-d.ts");
			expect(listed).toStrictEqual([DEFAULT_PROJECT]);
		});

		it("should mark a hidden error that stopped the check of a referenced project", async ({
			expect,
		}) => {
			expect.assertions(1);

			const sharedError = "shared/other.ts(1,1): error TS2322: Bad source.";

			await expect(
				readStoppedAsync({
					check: {
						exitCode: 2,
						stdout: `lib/bad.ts(1,14): error TS1134: Bad.\n${sharedError}`,
					},
					ignoreSourceErrors: true,
					listings: {
						[APP_PROJECT]: { stdout: listing(SPEC) },
						[LIB_PROJECT]: {
							exitCode: 2,
							stdout: listing(
								"lib/bad.ts(1,14): error TS1134: Bad.",
								"/project/lib/bad.ts",
							),
						},
						[SHARED_PROJECT]: { stdout: listing("/project/shared/other.ts") },
					},
					tsconfig: APP_PROJECT,
					tsconfigs: REFERENCED_TSCONFIGS,
				}),
			).resolves.toStrictEqual([
				["lib/bad.ts", true],
				["shared/other.ts", false],
			]);
		});
	});
});
