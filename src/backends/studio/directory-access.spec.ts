import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import process from "node:process";
import { describe, it, type TestContext, vi } from "vitest";

import { ConfigError } from "../../config/errors.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { answerDirectoryCheck, checkPluginsAccessAsync } from "./directory-access.ts";

type ExecCallback = (cause: Error | null, stdout: string, stderr: string) => void;
type Exec = (file: string, args: Array<string>, options: object, callback: ExecCallback) => unknown;

const PLUGINS = "/home/me/Documents/Roblox/Plugins";
const EXEC_PATH = "/opt/node";
const COMMAND = "__check-directory-access";
const HINT =
	"In System Settings > Privacy & Security > Files & Folders, permit access to this folder " +
	"for the app that runs jest-roblox. The binary that needs access is /opt/node.";
const EXPIRED = `No access to the Studio plugins folder ${PLUGINS} after 30 seconds. macOS is probably waiting for a person to permit access.`;

function useFakeTimers(onTestFinished: TestContext["onTestFinished"]): void {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
}

function answering(answers: Record<string, string>) {
	const execFile = vi.fn<Exec>((...[, args, , callback]) => {
		callback(null, answers[args.at(-1)!] ?? "", "");
	});
	return { childProcess: fromAny<ChildProcessRunner, unknown>({ execFile }), execFile };
}

function silentChild() {
	const child = {
		kill: vi.fn<(signal: string) => boolean>(() => true),
		stderr: { destroy: vi.fn<() => void>() },
		stdout: { destroy: vi.fn<() => void>() },
		unref: vi.fn<() => void>(),
	};
	const callbacks: Array<ExecCallback> = [];
	const secondCall = Promise.withResolvers<void>();
	const execFile = vi.fn<Exec>((...args) => {
		callbacks.push(args[3]);
		if (callbacks.length === 2) {
			secondCall.resolve();
		}

		return child;
	});
	return {
		callbacks,
		child,
		childProcess: fromAny<ChildProcessRunner, unknown>({ execFile }),
		execFile,
		secondCall: secondCall.promise,
	};
}

async function checkAsync(childProcess: ChildProcessRunner, directory = PLUGINS): Promise<unknown> {
	return checkPluginsAccessAsync({
		childProcess,
		directory,
		execPath: EXEC_PATH,
		isSingleExecutable: true,
	}).catch((err) => err);
}

function checkedDirectories(execFile: ReturnType<typeof answering>["execFile"]) {
	return execFile.mock.calls.map(([, args]) => args.at(-1));
}

function answer(args: ReadonlyArray<string>, fileSystem: FileSystem) {
	const write = vi.fn<(text: string) => boolean>(() => true);
	const isAnswered = answerDirectoryCheck({ args, fileSystem, stdout: fromAny({ write }) });
	return { isAnswered, write };
}

describe("directory-access", () => {
	describe(checkPluginsAccessAsync, () => {
		it("should ask the running node binary to read the folder", async ({ expect }) => {
			expect.assertions(1);

			const { childProcess, execFile } = answering({});

			await checkPluginsAccessAsync({ childProcess, directory: PLUGINS });

			expect(execFile).toHaveBeenCalledExactlyOnceWith(
				process.execPath,
				["-e", expect.stringContaining("readdirSync(process.argv[1])"), PLUGINS],
				expect.objectContaining({ windowsHide: true }),
				expect.any(Function),
			);
		});

		it("should ask a single executable through its internal command", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, execFile } = answering({});

			await expect(checkAsync(childProcess)).resolves.toBeUndefined();
			expect(execFile).toHaveBeenCalledExactlyOnceWith(
				EXEC_PATH,
				[COMMAND, PLUGINS],
				expect.objectContaining({ windowsHide: true }),
				expect.any(Function),
			);
		});

		it("should start the child with the parent environment but no NODE_OPTIONS", async ({
			expect,
		}) => {
			expect.assertions(2);

			vi.stubEnv("NODE_OPTIONS", "--inspect-brk");
			vi.stubEnv("JEST_ROBLOX_TEST_MARKER", "kept");
			const { childProcess, execFile } = answering({});

			await checkAsync(childProcess);
			const options = execFile.mock.calls[0]![2];

			expect(options).toHaveProperty("env.JEST_ROBLOX_TEST_MARKER", "kept");
			expect(options).toHaveProperty("env.NODE_OPTIONS", undefined);
		});

		it("should leave no timer after the child answers", async ({ expect, onTestFinished }) => {
			expect.assertions(1);

			useFakeTimers(onTestFinished);

			await checkAsync(answering({}).childProcess);

			expect(vi.getTimerCount()).toBe(0);
		});

		it("should check each parent of a missing folder until one exists", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, execFile } = answering({
				"/home/me/Documents/Roblox": "ENOENT",
				[PLUGINS]: "ENOENT",
			});

			await expect(checkAsync(childProcess)).resolves.toBeUndefined();
			expect(checkedDirectories(execFile)).toStrictEqual([
				PLUGINS,
				"/home/me/Documents/Roblox",
				"/home/me/Documents",
			]);
		});

		it("should stop at the root when no parent exists", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, execFile } = answering({ "/a": "ENOENT", "/a/b": "ENOENT" });

			await expect(checkAsync(childProcess, "/a/b")).resolves.toBeUndefined();
			expect(checkedDirectories(execFile)).toStrictEqual(["/a/b", "/a"]);
		});

		it("should leave another read error to the install", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, execFile } = answering({ [PLUGINS]: "ENOTDIR" });

			await expect(checkAsync(childProcess)).resolves.toBeUndefined();
			expect(execFile).toHaveBeenCalledOnce();
		});

		it.for(["EPERM", "EACCES"])(
			"should name the plugins folder when a parent is refused with %s",
			async (code, { expect }) => {
				expect.assertions(3);

				const { childProcess } = answering({
					"/home/me/Documents/Roblox": code,
					[PLUGINS]: "ENOENT",
				});

				const error = await checkAsync(childProcess);

				expect(error).toBeInstanceOf(ConfigError);
				expect(error).toHaveProperty(
					"message",
					`Access to the Studio plugins folder ${PLUGINS} was refused (${code}). The probable cause is a macOS privacy setting.`,
				);
				expect(error).toHaveProperty("hint", HINT);
			},
		);

		it("should give up on a silent child after 30 seconds without waiting for its exit", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(8);

			useFakeTimers(onTestFinished);
			const { child, childProcess } = silentChild();
			const result = checkAsync(childProcess);

			vi.advanceTimersByTime(29_999);

			expect(child.kill).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);
			const error = await result;

			expect(error).toBeInstanceOf(ConfigError);
			expect(error).toHaveProperty("message", EXPIRED);
			expect(error).toHaveProperty("hint", HINT);
			expect(child.kill).toHaveBeenCalledExactlyOnceWith("SIGKILL");
			expect(child.unref).toHaveBeenCalledOnce();
			expect(child.stdout.destroy).toHaveBeenCalledOnce();
			expect(child.stderr.destroy).toHaveBeenCalledOnce();
		});

		it("should ignore an answer that comes after the time limit", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(2);

			useFakeTimers(onTestFinished);
			const { callbacks, childProcess, execFile } = silentChild();
			const result = checkAsync(childProcess);
			vi.advanceTimersByTime(30_000);
			callbacks[0]!(null, "ENOENT", "");

			await expect(result).resolves.toHaveProperty("message", EXPIRED);
			expect(execFile).toHaveBeenCalledOnce();
		});

		it("should share one time limit between the folder and its parents", async ({
			expect,
			onTestFinished,
		}) => {
			expect.assertions(3);

			useFakeTimers(onTestFinished);
			const { callbacks, child, childProcess, secondCall } = silentChild();
			const result = checkAsync(childProcess);
			vi.advanceTimersByTime(20_000);
			callbacks[0]!(null, "ENOENT", "");
			await secondCall;

			vi.advanceTimersByTime(9999);

			expect(child.kill).not.toHaveBeenCalled();

			vi.advanceTimersByTime(1);

			expect(child.kill).toHaveBeenCalledOnce();
			await expect(result).resolves.toHaveProperty("message", EXPIRED);
		});

		it.for([
			{
				name: "ends abnormally",
				execFile: (...args: Parameters<Exec>) => {
					args[3](new Error("spawn EAGAIN"), "", "");
				},
			},
			{
				name: "cannot start",
				execFile: () => {
					throw new Error("spawn EAGAIN");
				},
			},
		])("should fail with the cause when the child $name", async ({ execFile }, { expect }) => {
			expect.assertions(3);

			const error = await checkAsync(fromAny({ execFile }));

			expect(error).not.toBeInstanceOf(ConfigError);
			expect(error).toHaveProperty(
				"message",
				`Could not check access to the Studio plugins folder ${PLUGINS}: spawn EAGAIN`,
			);
			expect(error).toHaveProperty("cause", new Error("spawn EAGAIN"));
		});
	});

	describe(answerDirectoryCheck, () => {
		it.for([[], ["--version"], ["--version", PLUGINS], [COMMAND]])(
			"should leave the arguments %j to the CLI",
			(args, { expect }) => {
				expect.assertions(2);

				const { isAnswered, write } = answer(args, createMemoryFileSystem().fileSystem);

				expect(isAnswered).toBeFalse();
				expect(write).not.toHaveBeenCalled();
			},
		);

		it("should write nothing for a readable folder", ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem({ [`${PLUGINS}/a.rbxm`]: "" });

			const { isAnswered, write } = answer([COMMAND, PLUGINS], fileSystem);

			expect(isAnswered).toBeTrue();
			expect(write).not.toHaveBeenCalled();
		});

		it("should write the error code for a folder it cannot read", ({ expect }) => {
			expect.assertions(2);

			const { isAnswered, write } = answer(
				[COMMAND, PLUGINS],
				createMemoryFileSystem().fileSystem,
			);

			expect(isAnswered).toBeTrue();
			expect(write).toHaveBeenCalledExactlyOnceWith("ENOENT");
		});

		it("should not answer for a failure without a code", ({ expect }) => {
			expect.assertions(1);

			const fileSystem = fromAny<FileSystem, unknown>({
				readdirSync: () => {
					throw new Error("no code");
				},
			});

			expect(() => answer([COMMAND, PLUGINS], fileSystem)).toThrow("no code");
		});
	});
});
