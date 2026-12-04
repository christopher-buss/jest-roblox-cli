import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import type * as childProcess from "node:child_process";
import * as path from "node:path";
import { describe, it } from "vitest";

import type { ChildProcessRunner, FileSystem } from "../ports.ts";
import {
	callLuauFunctionsAsync,
	evaluateWithLuteAsync,
	findLuteBinary,
	type LuauFunctionCallRequest,
} from "./lute.ts";

const CONFIG_FILE = path.resolve("/project/configs/widget.config.luau");
const TEMPORARY_DIRECTORY = path.resolve("/temporary");
const VALUE = "<<config-loader:luau-config-value>>";
const ERROR = "<<config-loader:luau-config-error>>";

interface Reply {
	readonly error?: Partial<childProcess.ExecException>;
	readonly stderr?: string;
	readonly stdout?: string;
}

interface Invocation {
	readonly args: Array<string>;
	readonly binary: string;
	readonly cwd: string | undefined;
	readonly files: Array<string>;
	readonly timeout: number | undefined;
	readonly windowsHide: boolean | undefined;
}

type Callback = (error: Error | null, stdout: string, stderr: string) => void;

interface ExecOptions {
	readonly cwd?: string;
	readonly timeout?: number;
	readonly windowsHide?: boolean;
}

function setup({
	binary = "lute",
	configFile = CONFIG_FILE,
	fileSystemOverrides = {},
	run,
	seed = {},
	version = { stdout: "1.0.1\n" },
}: {
	binary?: string;
	configFile?: string;
	fileSystemOverrides?: Partial<FileSystem>;
	run?: Reply;
	seed?: Record<string, string>;
	version?: Reply;
}) {
	const memory = createMemoryFileSystem({
		[configFile]: "return {}",
		[path.join(TEMPORARY_DIRECTORY, "keep")]: "",
		...seed,
	});
	const { volume } = memory;
	const fileSystem = { ...memory.fileSystem, ...fileSystemOverrides } satisfies FileSystem;
	const invocations: Array<Invocation> = [];
	const execFile: typeof childProcess.execFile = fromAny(
		// eslint-disable-next-line better-max-params/better-max-params -- fakes the Node execFile signature.
		(command: string, args: Array<string>, options: ExecOptions, callback: Callback) => {
			invocations.push({
				args,
				binary: command,
				cwd: options.cwd,
				files:
					args[0] === "run"
						? [
								args[1]!,
								path.join(path.dirname(args[1]!), ".luaurc"),
								...args.slice(3),
							].map((file) => fileSystem.readFileSync(file, "utf-8"))
						: [],
				timeout: options.timeout,
				windowsHide: options.windowsHide,
			});
			const reply = (args[0] === "--version" ? version : run) ?? { stdout: "" };
			const error =
				reply.error === undefined ? null : Object.assign(new Error("failed"), reply.error);
			callback(error, reply.stdout ?? "", reply.stderr ?? "");
			return fromAny({});
		},
	);
	const runner: ChildProcessRunner = fromAny({ execFile });

	async function evaluateAsync() {
		return evaluateWithLuteAsync(
			{
				binary: { path: binary, variable: "WIDGET_LUTE_PATH" },
				configFile,
				unreadable: { line: 4, syntax: "a function call" },
			},
			{ childProcess: runner, fileSystem, temporaryDirectory: TEMPORARY_DIRECTORY },
		);
	}

	async function callAsync(calls: LuauFunctionCallRequest["calls"]) {
		return callLuauFunctionsAsync(
			{ binary: { path: binary, variable: "WIDGET_LUTE_PATH" }, calls, configFile },
			{ childProcess: runner, fileSystem, temporaryDirectory: TEMPORARY_DIRECTORY },
		);
	}

	function leftovers(): Array<string> {
		return fileSystem
			.readdirSync(TEMPORARY_DIRECTORY)
			.map(String)
			.filter((name) => name !== "keep");
	}

	return { callAsync, evaluateAsync, invocations, leftovers, volume };
}

describe(evaluateWithLuteAsync, () => {
	it("should return the value after the value sentinel and skip the config's own prints", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({
			run: { stdout: `hello\n${VALUE}{"x":1}\n\n${VALUE}{"test":{"verbose":true}}\n` },
		});

		await expect(evaluateAsync()).resolves.toStrictEqual({
			functions: [],
			value: { test: { verbose: true } },
		});
	});

	it("should run the bootstrap with the config's module name from the config's directory", async ({
		expect,
	}) => {
		expect.assertions(4);

		const { evaluateAsync, invocations } = setup({ run: { stdout: `${VALUE}{}` } });

		await evaluateAsync();

		const run = invocations[1]!;
		const bootstrap = run.args[1]!;

		expect([run.binary, ...run.args]).toStrictEqual([
			"lute",
			"run",
			bootstrap,
			"widget.config",
		]);
		expect(run.cwd).toBe(path.dirname(CONFIG_FILE));
		expect(run.files[0]).toContain('require("@luau-config-directory/"');
		expect(JSON.parse(run.files[1]!)).toStrictEqual({
			aliases: { "luau-config-directory": path.dirname(CONFIG_FILE).replaceAll("\\", "/") },
		});
	});

	it("should write the bootstrap with the sentinels the parser reads", async ({ expect }) => {
		expect.assertions(3);

		const { evaluateAsync, invocations } = setup({ run: { stdout: `${VALUE}{}` } });

		await evaluateAsync();

		const source = invocations[1]!.files[0]!;

		expect(source).toContain(`local VALUE_SENTINEL = "${VALUE}"`);
		expect(source).toContain(`local ERROR_SENTINEL = "${ERROR}"`);
		expect(source).not.toMatch(/__[A-Z_]+__/);
	});

	it("should run lute hidden on a bootstrap in a named temporary folder", async ({ expect }) => {
		expect.assertions(2);

		const { evaluateAsync, invocations } = setup({ run: { stdout: `${VALUE}{}` } });

		await evaluateAsync();

		const run = invocations[1]!;

		expect(path.relative(TEMPORARY_DIRECTORY, run.args[1]!)).toMatch(
			/^config-loader-luau-\w+[/\\]bootstrap\.luau$/,
		);
		expect(run.windowsHide).toBeTrue();
	});

	it("should give the config directory alias forward slashes", async ({ expect }) => {
		expect.assertions(1);

		const { evaluateAsync, invocations } = setup({
			configFile: path.resolve("/project/configs\\nested/jest.config.luau"),
			run: { stdout: `${VALUE}{}` },
		});

		await evaluateAsync();

		expect(JSON.parse(invocations[1]!.files[1]!)).toStrictEqual({
			aliases: {
				"luau-config-directory": `${path.resolve("/").replaceAll("\\", "/")}project/configs/nested`,
			},
		});
	});

	it("should read the value line apart from what lute prints after it", async ({ expect }) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({ run: { stdout: `${VALUE}{"a":1}\nlute exited\n` } });

		await expect(evaluateAsync()).resolves.toStrictEqual({ functions: [], value: { a: 1 } });
	});

	it("should name the config when the value lute printed is not a Luau value", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({ run: { stdout: `${VALUE}{"test":{"verbose":null}}` } });

		await expect(evaluateAsync()).rejects.toThrow(
			`Luau config ${CONFIG_FILE} gave lute output that is not a Luau value`,
		);
	});

	it("should read a value whose string holds the sentinel text", async ({ expect }) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({ run: { stdout: `\n${VALUE}{"name":"${VALUE}{}"}\n` } });

		await expect(evaluateAsync()).resolves.toStrictEqual({
			functions: [],
			value: { name: `${VALUE}{}` },
		});
	});

	it.for([VALUE, ERROR])(
		"should name the config when the line after %s is not JSON",
		async (sentinel, { expect }) => {
			expect.assertions(2);

			const { evaluateAsync } = setup({ run: { stdout: `${sentinel}{"x":` } });
			const evaluation = evaluateAsync();

			await expect(evaluation).rejects.toThrow(
				`Luau config ${CONFIG_FILE} gave lute output that is not JSON: `,
			);
			await expect(evaluation).rejects.toHaveProperty("cause.name", "SyntaxError");
		},
	);

	it("should name the config when the error lute printed is not a bootstrap error", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({ run: { stdout: `${ERROR}{"kind":"other"}` } });

		await expect(evaluateAsync()).rejects.toThrow(
			`Luau config ${CONFIG_FILE} gave a lute error that is not a bootstrap error: `,
		);
	});

	it("should put each bootstrap in a new folder and remove it after success", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { evaluateAsync, invocations, leftovers } = setup({ run: { stdout: `${VALUE}{}` } });

		await evaluateAsync();
		await evaluateAsync();

		expect(path.dirname(invocations[1]!.args[1]!)).not.toBe(
			path.dirname(invocations[3]!.args[1]!),
		);
		expect(leftovers()).toStrictEqual([]);
	});

	it("should remove the bootstrap folder after a failure", async ({ expect }) => {
		expect.assertions(2);

		const { evaluateAsync, leftovers } = setup({
			run: { stdout: `${ERROR}{"kind":"evaluate","message":"boom"}` },
		});

		await expect(evaluateAsync()).rejects.toThrow("boom");
		expect(leftovers()).toStrictEqual([]);
	});

	it("should run the binary it is given", async ({ expect }) => {
		expect.assertions(2);

		const { evaluateAsync, invocations } = setup({
			binary: "/tools/custom-binary",
			run: { stdout: `${VALUE}{}` },
		});

		await evaluateAsync();

		expect(invocations.map(({ binary }) => binary)).toStrictEqual([
			"/tools/custom-binary",
			"/tools/custom-binary",
		]);
		expect(invocations[1]!.timeout).toBeGreaterThan(0);
	});

	it("should say lute is needed and name the unreadable line when the binary is missing", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { evaluateAsync, invocations } = setup({
			binary: "/missing/binary",
			version: { error: { code: "ENOENT" } },
		});

		await expect(evaluateAsync()).rejects.toThrowWithMessage(
			Error,
			`Luau config ${CONFIG_FILE}:4 holds a function call, which needs lute to run, and "/missing/binary" was not found. Install lute 1.x (https://github.com/luau-lang/lute) or set WIDGET_LUTE_PATH to its path.`,
		);
		expect(invocations).toHaveLength(1);
	});

	it.for(["2.0.0", "lute 0.9.1", "garbage"])(
		"should reject a binary whose version prints %s",
		async (printed, { expect }) => {
			expect.assertions(1);

			const { evaluateAsync } = setup({ version: { stdout: `${printed}\n` } });

			await expect(evaluateAsync()).rejects.toThrow(
				`Luau config ${CONFIG_FILE} needs lute 1.x, but "`,
			);
		},
	);

	it("should accept a version printed after the program name", async ({ expect }) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({
			run: { stdout: `${VALUE}{"a":1}` },
			version: { stdout: "lute 1.4.0-rc.1\n" },
		});

		await expect(evaluateAsync()).resolves.toStrictEqual({ functions: [], value: { a: 1 } });
	});

	it("should name the version command when it fails to run", async ({ expect }) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({
			version: { error: { code: "EACCES", message: "denied" } },
		});

		await expect(evaluateAsync()).rejects.toThrow(/--version" failed: denied$/);
	});

	it.for([
		["the version check", { version: { error: { killed: true } } }],
		["the run", { run: { error: { killed: true }, stdout: "partial" } }],
	] as const)("should name the file when %s times out", async ([, replies], { expect }) => {
		expect.assertions(1);

		const { evaluateAsync } = setup(replies);

		await expect(evaluateAsync()).rejects.toThrow(
			new RegExp(
				`^Luau config ${RegExp.escape(CONFIG_FILE)} did not finish in lute within \\d+ms\\.$`,
			),
		);
	});

	it("should pass on lute's message when the config fails to evaluate", async ({ expect }) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({
			run: {
				stdout: `${ERROR}{"kind":"evaluate","message":"widget.config.luau:2: attempt to call a nil value\\n"}\n`,
			},
		});

		await expect(evaluateAsync()).rejects.toThrowWithMessage(
			Error,
			`Luau config ${CONFIG_FILE} failed in lute: widget.config.luau:2: attempt to call a nil value`,
		);
	});

	it("should name what the config returned when it is not a table", async ({ expect }) => {
		expect.assertions(1);

		const { evaluateAsync } = setup({
			run: { stdout: `${ERROR}{"kind":"root","type":"a number"}` },
		});

		await expect(evaluateAsync()).rejects.toThrowWithMessage(
			Error,
			`Luau config ${CONFIG_FILE} must return a table, but it returned a number`,
		);
	});

	it.for([
		[["test", "setupFiles", 2], "at test.setupFiles[2]"],
		[[], "at its root"],
	] as const)(
		"should name the value at %j that cannot serialize",
		async ([keyPath, location], { expect }) => {
			expect.assertions(1);

			const { evaluateAsync } = setup({
				run: {
					stdout: `${ERROR}${JSON.stringify({ kind: "serialize", path: keyPath, type: "a function" })}`,
				},
			});

			await expect(evaluateAsync()).rejects.toThrowWithMessage(
				Error,
				`Luau config ${CONFIG_FILE} holds a function ${location}, which cannot cross into JSON. Move that value to a TypeScript config.`,
			);
		},
	);

	it.for([
		[{ error: { code: 1 }, stderr: " lute crashed \n", stdout: "noise" }, "lute crashed"],
		[{ error: { code: 1 }, stdout: " noise \n" }, "noise"],
		[{ error: { code: 1, message: "Command failed" } }, "Command failed"],
		[{}, "no output"],
	] as const)(
		"should pass on what lute printed when no sentinel arrives (%#)",
		async ([run, message], { expect }) => {
			expect.assertions(1);

			const { evaluateAsync } = setup({ run });

			await expect(evaluateAsync()).rejects.toThrowWithMessage(
				Error,
				`Luau config ${CONFIG_FILE} failed in lute: ${message}`,
			);
		},
	);
});

describe(callLuauFunctionsAsync, () => {
	it("should run the bootstrap once with the calls file and skip the version check", async ({
		expect,
	}) => {
		expect.assertions(3);

		const { callAsync, invocations } = setup({
			run: { stdout: `${VALUE}[{"value":["a"]},{}]` },
		});

		await expect(
			callAsync([
				{ below: ["a", "b"], path: ["roots"] },
				{ below: undefined, path: ["options", "label"] },
			]),
		).resolves.toStrictEqual([["a"], undefined]);
		expect(
			invocations.map(({ args }) => args.slice(3).map((file) => path.basename(file))),
		).toStrictEqual([["calls.json"]]);
		expect(JSON.parse(invocations[0]!.files[2]!)).toStrictEqual([
			{ below: ["a", "b"], path: ["roots"] },
			{ path: ["options", "label"] },
		]);
	});

	it("should name the file when a call times out", async ({ expect }) => {
		expect.assertions(1);

		const { callAsync } = setup({ run: { error: { killed: true } } });

		await expect(callAsync([{ below: 1, path: ["threshold"] }])).rejects.toThrow(
			`Luau config ${CONFIG_FILE} did not finish in lute within`,
		);
	});
});

describe(findLuteBinary, () => {
	it.for([
		["the tool's variable", { LUTE_PATH: "/shared", WIDGET_LUTE_PATH: "/tool" }, "/tool"],
		[
			"LUTE_PATH when the tool's is empty",
			{ LUTE_PATH: "/shared", WIDGET_LUTE_PATH: "" },
			"/shared",
		],
		["lute on PATH when neither is set", { LUTE_PATH: "" }, "lute"],
	] as const)("should take %s", ([, environment, expected], { expect }) => {
		expect.assertions(1);

		expect(findLuteBinary(environment, "WIDGET_LUTE_PATH")).toStrictEqual({
			path: expected,
			variable: "WIDGET_LUTE_PATH",
		});
	});
});
