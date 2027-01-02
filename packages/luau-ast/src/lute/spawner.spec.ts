import { fromPartial } from "@total-typescript/shoehorn";

import path from "node:path";
import process from "node:process";
import { describe, it, vi } from "vitest";

import type { RunSync } from "./binary.ts";
import { spawnLute, writeTemporaryLuauScript } from "./spawner.ts";

function fakeRun(...replies: Array<() => string>) {
	const run = vi.fn<RunSync>();
	for (const reply of [() => "lute 1.0.1\n", ...replies]) {
		run.mockImplementationOnce(reply);
	}

	return run;
}

describe("spawner", () => {
	describe(spawnLute, () => {
		it("should run the script with the lute that LUTE_PATH names", ({ expect }) => {
			expect.assertions(2);

			const run = fakeRun(() => "output data");
			const host = { environment: { LUTE_PATH: "/tools/lute" }, execute: run };

			expect(
				spawnLute({ args: ["arg1", "arg2"], scriptPath: "/tmp/script.luau" }, host),
			).toBe("output data");
			expect(run).toHaveBeenLastCalledWith(
				"/tools/lute",
				["run", "/tmp/script.luau", "--", "arg1", "arg2"],
				{ encoding: "utf-8", maxBuffer: 1024 * 1024, timeout: 30_000, windowsHide: true },
			);
		});

		it("should reject an unsupported lute before it runs the script", ({ expect }) => {
			expect.assertions(2);

			const run = vi.fn<RunSync>(() => "lute 2.0.0\n");

			expect(() => {
				return spawnLute(
					{ args: [], scriptPath: "x.luau" },
					{ environment: {}, execute: run },
				);
			}).toThrow(
				'This Luau script needs lute 1.x, but "lute --version" printed "lute 2.0.0".',
			);
			expect(run).toHaveBeenCalledOnce();
		});

		it("should pass custom maxBuffer and timeout", ({ expect }) => {
			expect.assertions(1);

			const run = fakeRun(() => "");
			spawnLute(
				{
					args: ["x"],
					maxBuffer: 5 * 1024 * 1024,
					scriptPath: "/tmp/script.luau",
					timeout: 60_000,
				},
				{ environment: {}, execute: run },
			);

			expect(run).toHaveBeenLastCalledWith("lute", ["run", "/tmp/script.luau", "--", "x"], {
				encoding: "utf-8",
				maxBuffer: 5 * 1024 * 1024,
				timeout: 60_000,
				windowsHide: true,
			});
		});

		it("should pass on a failure of the script unchanged", ({ expect }) => {
			expect.assertions(1);

			const failure = Object.assign(new Error("process denied"), { code: "EACCES" });
			const run = fakeRun(() => {
				throw failure;
			});

			expect(() => {
				return spawnLute(
					{ args: [], scriptPath: "x.luau" },
					{ environment: {}, execute: run },
				);
			}).toThrow(failure);
		});
	});

	describe(writeTemporaryLuauScript, () => {
		it("should write a process-specific script after creating its directory", ({ expect }) => {
			expect.assertions(4);

			const calls: Array<unknown> = [];
			const mkdir = vi.fn<(...args: Array<unknown>) => void>((...args) => {
				calls.push(args);
			});
			const write = vi.fn<(...args: Array<unknown>) => void>((...args) => {
				calls.push(args);
			});
			const files = fromPartial<NonNullable<Parameters<typeof writeTemporaryLuauScript>[1]>>({
				mkdirSync: mkdir,
				writeFileSync: write,
			});

			const script = writeTemporaryLuauScript({ name: "worker", source: "return 7" }, files);

			expect(path.basename(script)).toBe(`worker.${String(process.pid)}.luau`);
			expect(path.basename(path.dirname(script))).toBe("luau-ast");
			expect(path.isAbsolute(script)).toBeTrue();
			expect(calls).toStrictEqual([
				[path.dirname(script), { recursive: true }],
				[script, "return 7"],
			]);
		});
	});
});
