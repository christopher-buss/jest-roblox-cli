import { createFakeChild } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import type { Buffer } from "node:buffer";
import { describe, it, vi } from "vitest";

import type { ChildProcessRunner } from "../../../process/child-process.ts";
import { createRengineLauncher } from "./process.ts";

describe(createRengineLauncher, () => {
	it("should return what --version printed", ({ expect }) => {
		expect.assertions(2);

		const execFileSync = vi
			.fn<(...args: Array<unknown>) => string>()
			.mockReturnValue("r-engine 0.27.0\n");
		const launcher = createRengineLauncher(
			fromAny<ChildProcessRunner, unknown>({ execFileSync }),
		);

		expect(launcher.readVersion("bin/r-engine")).toBe("r-engine 0.27.0\n");
		expect(execFileSync).toHaveBeenCalledWith("bin/r-engine", ["--version"], {
			encoding: "utf-8",
			windowsHide: true,
		});
	});

	it("should name the install and rEnginePath when r-engine cannot run", ({ expect }) => {
		expect.assertions(1);

		const launcher = createRengineLauncher(
			fromAny<ChildProcessRunner, unknown>({
				execFileSync: () => {
					throw new Error("spawn r-engine ENOENT");
				},
			}),
		);

		expect(() => launcher.readVersion("r-engine")).toThrow(
			'The r-engine backend could not run "r-engine --version": spawn r-engine ENOENT. ' +
				"Install r-engine (https://github.com/Anime-Vanguards/r-engine) or set rEnginePath.",
		);
	});

	it("should send the jobs on stdin and return the exit code, stdout and stderr", async ({
		expect,
	}) => {
		expect.assertions(3);

		const child = createFakeChild();
		const spawn = vi.fn<(...args: Array<unknown>) => typeof child>().mockReturnValue(child);
		const launcher = createRengineLauncher(fromAny<ChildProcessRunner, unknown>({ spawn }));
		const stdin: Array<string> = [];
		child.stdin.on("data", (chunk: Buffer) => {
			stdin.push(chunk.toString());
		});

		const run = launcher.runBatchAsync({ input: '{"jobs":[]}', rEnginePath: "r-engine" });
		child.stdout.write('{"results"');
		child.stdout.end(":[]}");
		child.stderr.write("warn");
		child.stderr.end("ing");
		await Promise.all(
			[child.stdout, child.stderr].map(async (stream) => {
				return new Promise((resolve) => {
					stream.on("end", resolve);
				});
			}),
		);
		child.emit("close", 0);

		await expect(run).resolves.toStrictEqual({
			exitCode: 0,
			stderr: "warning",
			stdout: '{"results":[]}',
		});
		expect(stdin.join("")).toBe('{"jobs":[]}');
		expect(spawn).toHaveBeenCalledWith("r-engine", ["run", "--batch", "-"], {
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
	});

	it("should reject when r-engine cannot start", async ({ expect }) => {
		expect.assertions(1);

		const child = createFakeChild();
		const launcher = createRengineLauncher(
			fromAny<ChildProcessRunner, unknown>({ spawn: () => child }),
		);

		const run = launcher.runBatchAsync({ input: "", rEnginePath: "r-engine" });
		child.emit("error", new Error("spawn r-engine ENOENT"));

		await expect(run).rejects.toThrow("spawn r-engine ENOENT");
	});
});
