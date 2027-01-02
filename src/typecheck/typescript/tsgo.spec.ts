import { fromAny } from "@total-typescript/shoehorn";

import type * as childProcess from "node:child_process";
import * as path from "node:path";
import process from "node:process";
import type { MockInstance } from "vitest";
import { it as baseIt, describe, vi } from "vitest";

import { warmUp } from "#test/helpers/unit/warm-up.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import { spawnTsgoAsync } from "./tsgo.ts";

const TSC_MANIFEST = JSON.stringify({ bin: { tsc: "./bin/tsc" }, version: "7.0.2" });

function readingText(contents: string): FileSystem {
	return fromAny({
		readFileSync: (filePath: string) => {
			return filePath.endsWith("package.json") ? TSC_MANIFEST : contents;
		},
	});
}

function throwingOnRead(failure: unknown): FileSystem {
	return fromAny({
		readFileSync: (filePath: string) => {
			if (filePath.endsWith("package.json")) {
				return TSC_MANIFEST;
			}

			throw failure;
		},
	});
}

async function spawnFlagsAsync(fileSystem: FileSystem, tsconfig?: string): Promise<Array<string>> {
	const invocations: Array<Array<string>> = [];
	const child: childProcess.ChildProcess = fromAny({ once: () => child });
	const execFile: typeof childProcess.execFile = fromAny(
		(
			...[, commandArguments, , callback]: [
				string,
				Array<string>,
				unknown,
				(error: null, stdout: string, stderr: string) => void,
			]
		) => {
			invocations.push(commandArguments);
			callback(null, "", "");
			return child;
		},
	);
	const runner: ChildProcessRunner = fromAny({ execFile });

	await spawnTsgoAsync({
		childProcess: runner,
		files: [],
		fileSystem,
		resolveModule: (specifier) => path.join("/modules", specifier),
		rootDir: "/project",
		runTimeout: 1000,
		spawnTimeout: 1000,
		tsconfig,
	});

	return invocations[0]!.slice(1);
}

const it = baseIt.extend(
	"warm",
	{ auto: true, scope: "file" },
	warmUp(async () => spawnFlagsAsync(readingText("{}"))),
);

describe("tsgo", () => {
	describe(spawnTsgoAsync, () => {
		it("should name TypeScript when the run deadline kills it", async ({ expect }) => {
			expect.assertions(1);

			const child: childProcess.ChildProcess = fromAny({ once: () => child });
			const execFile: typeof childProcess.execFile = fromAny(
				(
					...args: [
						string,
						Array<string>,
						unknown,
						(error: Error, stdout: string, stderr: string) => void,
					]
				) => {
					args[3](Object.assign(new Error("killed"), { killed: true }), "", "");
					return child;
				},
			);

			await expect(
				spawnTsgoAsync({
					childProcess: fromAny({ execFile }),
					files: [],
					fileSystem: readingText("{}"),
					resolveModule: (specifier) => path.join("/modules", specifier),
					rootDir: "/project",
					runTimeout: 1000,
					spawnTimeout: 1000,
				}),
			).rejects.toThrow("TypeScript typecheck timed out after 1000ms (timeout)");
		});

		it("should spawn tsrs before any other checker", async ({ expect }) => {
			expect.assertions(1);

			const manifests: Record<string, string> = {
				"@typescript/native": TSC_MANIFEST,
				"tsrs": JSON.stringify({
					bin: { tsrs: "./bin/tsrs" },
					version: "0.25.0-ts7.1.0-beta",
				}),
				"typescript": TSC_MANIFEST,
			};
			const scripts: Array<string> = [];
			const child: childProcess.ChildProcess = fromAny({ once: () => child });
			const execFile: typeof childProcess.execFile = fromAny(
				(
					...[, commandArguments, , callback]: [
						string,
						Array<string>,
						unknown,
						(error: null, stdout: string, stderr: string) => void,
					]
				) => {
					scripts.push(commandArguments[0]!);
					callback(null, "", "");
					return child;
				},
			);

			await spawnTsgoAsync({
				childProcess: fromAny({ execFile }),
				files: [],
				fileSystem: fromAny({
					readFileSync: (filePath: string) => {
						return manifests[
							path.dirname(path.relative("/modules", filePath)).replaceAll("\\", "/")
						];
					},
				}),
				resolveModule: (specifier) => path.join("/modules", specifier),
				rootDir: "/project",
				runTimeout: 1000,
				spawnTimeout: 1000,
			});

			expect(scripts[0]).toBe(path.join("/modules", "tsrs", "bin", "tsrs"));
		});
	});

	describe("tsgo composite detection", () => {
		it("should build when compilerOptions.composite is true", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText(
				JSON.stringify({ compilerOptions: { composite: true } }),
			);

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--build");
		});

		it("should not build when composite is absent", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText(JSON.stringify({ compilerOptions: { strict: true } }));

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--noEmit");
		});

		it("should not build when compilerOptions is absent", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText(JSON.stringify({ include: ["src"] }));

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--noEmit");
		});

		it("should not build when compilerOptions is null", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText('{ "compilerOptions": null }');

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--noEmit");
		});

		it("should not build when compilerOptions is an array", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText('{ "compilerOptions": [] }');

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--noEmit");
		});

		it("should not build when tsconfig does not exist", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = throwingOnRead(new Error("ENOENT"));

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--noEmit");
		});

		it("should not build on malformed JSON", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText("not json{{{");

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--noEmit");
		});

		it("should detect composite in tsconfig with comments", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText(
				'// this is a comment\n{ "compilerOptions": { "composite": true } }',
			);

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--build");
		});

		it("should detect composite in tsconfig with trailing commas", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText('{ "compilerOptions": { "composite": true, }, }');

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--build");
		});

		it("should warn when custom tsconfig cannot be read", async ({ expect }) => {
			expect.assertions(2);

			const stderrSpy = vi.spyOn(process.stderr, "write").mockReturnValue(true);

			const fileSystem = throwingOnRead(new Error("ENOENT"));

			await expect(spawnFlagsAsync(fileSystem, "tsconfig.build.json")).resolves.toContain(
				"--noEmit",
			);
			expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining("tsconfig.build.json"));
		});

		it("should warn with stringified error when thrown value is not an Error", async ({
			expect,
		}) => {
			expect.assertions(2);

			const stderrSpy = vi.spyOn(process.stderr, "write").mockReturnValue(true);

			const fileSystem = throwingOnRead("raw string error");

			await expect(spawnFlagsAsync(fileSystem, "tsconfig.build.json")).resolves.toContain(
				"--noEmit",
			);
			expect(stderrSpy).toHaveBeenCalledWith(expect.stringContaining("raw string error"));
		});

		it("should not warn when default tsconfig does not exist", async ({ expect }) => {
			expect.assertions(2);

			const stderrSpy = vi.spyOn(process.stderr, "write").mockReturnValue(true);

			const fileSystem = throwingOnRead(new Error("ENOENT"));

			await expect(spawnFlagsAsync(fileSystem)).resolves.toContain("--noEmit");
			expect(stderrSpy).not.toHaveBeenCalled();
		});

		it("should resolve custom tsconfig path against root directory", async ({ expect }) => {
			expect.assertions(1);

			const fileSystem = readingText(
				JSON.stringify({ compilerOptions: { composite: true } }),
			);
			const readFile: MockInstance<(file: string, encoding: BufferEncoding) => string> =
				vi.spyOn(fileSystem, "readFileSync");

			await spawnFlagsAsync(fileSystem, "tsconfig.build.json");

			expect(readFile).toHaveBeenCalledWith(
				path.resolve("/project", "tsconfig.build.json"),
				"utf-8",
			);
		});
	});
});
