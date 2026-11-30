import type { MemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import type { Buffer } from "node:buffer";
import process from "node:process";
import { assert, describe, it, type MockInstance, type TestContext, vi } from "vitest";

import { writeAgedFile } from "#test/helpers/unit/aged-file.ts";
import type { FileSystem } from "../utils/file-system.ts";
import { tryComputeRojoInputsHashAsync } from "./rojo-inputs.ts";

const PROJECT = "/project/default.project.json";
const DIGEST_CACHE = "/project/.jest-roblox/input-digests";

function writeRawProject(contents: string): MemoryFileSystem {
	return createMemoryFileSystem({ [PROJECT]: contents });
}

function writeProject(tree: JSONObject): MemoryFileSystem {
	return writeRawProject(JSON.stringify({ name: "test", tree }));
}

async function hashOfAsync(
	fileSystem: FileSystem,
	{
		luauRoots = [],
		projectJson,
	}: { luauRoots?: Array<string>; projectJson?: string | undefined } = {},
): Promise<string> {
	const hash = await tryComputeRojoInputsHashAsync({
		digestCacheFile: DIGEST_CACHE,
		fileSystem,
		luauRoots,
		projectJson,
		rojoProjectPath: PROJECT,
		rootDirectory: "/project",
	});
	assert(hash !== undefined, "expected the rojo inputs to hash");
	return hash;
}

async function warningOfAsync(
	fileSystem: FileSystem,
	expect: TestContext["expect"],
): Promise<string> {
	const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
	try {
		await expect(
			tryComputeRojoInputsHashAsync({
				digestCacheFile: DIGEST_CACHE,
				fileSystem,
				luauRoots: [],
				rojoProjectPath: PROJECT,
				rootDirectory: "/project",
			}),
		).resolves.toBeUndefined();

		return write.mock.calls.map(([chunk]) => String(chunk)).join("");
	} finally {
		write.mockRestore();
	}
}

async function hashWithDelayedReadAsync(delayedPath: string): Promise<string> {
	const { fileSystem, volume } = writeProject({
		$className: "DataModel",
		Inc: { $path: "include" },
	});
	volume.mkdirSync("/project/include", { recursive: true });
	volume.writeFileSync("/project/include/a.lua", "a");
	volume.writeFileSync("/project/include/b.lua", "b");

	const releasePath =
		delayedPath === "/project/include/a.lua"
			? "/project/include/b.lua"
			: "/project/include/a.lua";
	const { promise: delayed, resolve: releaseDelayed } = Promise.withResolvers<void>();
	const readFile = fileSystem.promises.readFile.bind(fileSystem.promises);
	vi.spyOn(fileSystem.promises, "readFile").mockImplementation(async (filePath) => {
		if (typeof filePath === "string" && filePath === delayedPath) {
			await delayed;
		}

		const contents = await readFile(filePath);
		if (typeof filePath === "string" && filePath === releasePath) {
			setImmediate(releaseDelayed);
		}

		return contents;
	});

	return hashOfAsync(fileSystem);
}

describe(tryComputeRojoInputsHashAsync, () => {
	it("should not probe mount paths when the project declares none", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = writeProject({ $className: "DataModel" });
		const stat = vi.spyOn(fileSystem.promises, "stat");

		await hashOfAsync(fileSystem);

		expect(stat).not.toHaveBeenCalled();
	});

	it("should reuse recorded digests rather than re-read an unchanged mount", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		writeAgedFile(fileSystem, "/project/include/a.lua", "-- v1");
		const before = await hashOfAsync(fileSystem);

		const readFile: MockInstance<(file: string) => Promise<Buffer<ArrayBuffer>>> = vi.spyOn(
			fileSystem.promises,
			"readFile",
		);

		await expect(hashOfAsync(fileSystem)).resolves.toBe(before);
		expect(readFile).not.toHaveBeenCalledWith("/project/include/a.lua");
	});

	it("should still move when a file changes under a warm digest cache", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		writeAgedFile(fileSystem, "/project/include/a.lua", "-- v1");
		const before = await hashOfAsync(fileSystem);

		writeAgedFile(fileSystem, "/project/include/a.lua", "-- v2 is longer");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should hash the same tree the same wherever the root sits", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = createMemoryFileSystem();

		volume.mkdirSync("/elsewhere/include", { recursive: true });
		const projectText = JSON.stringify({
			name: "test",
			tree: { $className: "DataModel", Inc: { $path: "include" } },
		});
		volume.writeFileSync("/elsewhere/default.project.json", projectText);
		writeAgedFile(fileSystem, "/elsewhere/include/a.lua", "-- v1");
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync(PROJECT, projectText);
		writeAgedFile(fileSystem, "/project/include/a.lua", "-- v1");

		await expect(
			tryComputeRojoInputsHashAsync({
				digestCacheFile: "/elsewhere/.jest-roblox/input-digests",
				fileSystem,
				luauRoots: [],
				rojoProjectPath: "/elsewhere/default.project.json",
				rootDirectory: "/elsewhere",
			}),
		).resolves.toBe(await hashOfAsync(fileSystem));
	});

	it("should hash the project text the caller holds rather than the file on disk", async ({
		expect,
	}) => {
		expect.assertions(2);

		const { fileSystem, volume } = createMemoryFileSystem();

		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/a.lua", "x");
		const held = JSON.stringify({
			name: "test",
			tree: { $className: "DataModel", Inc: { $path: "include" } },
		});

		const first = await hashOfAsync(fileSystem, { luauRoots: [], projectJson: held });

		expect(first).toMatch(/^[a-f0-9]{64}$/);
		await expect(
			hashOfAsync(fileSystem, { luauRoots: [], projectJson: `${held} ` }),
		).resolves.not.toBe(first);
	});

	it("should return a sha256 digest", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = writeProject({ $className: "DataModel" });

		await expect(hashOfAsync(fileSystem)).resolves.toMatch(/^[a-f0-9]{64}$/);
	});

	it("should keep the digest of a fixed tree across releases", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/a.lua", "a");
		volume.writeFileSync("/project/include/b.lua", "b");

		await expect(hashOfAsync(fileSystem)).resolves.toBe(
			"f888534c76e0ce3f7162d8cb4805704226068f9eb0a071733121572ae33e7593",
		);
	});

	it("should not depend on the order a directory lists its entries in", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/a.lua", "a");
		volume.writeFileSync("/project/include/b.lua", "b");
		const listed = await hashOfAsync(fileSystem);
		const readdir = fileSystem.promises.readdir.bind(fileSystem.promises);
		vi.spyOn(fileSystem.promises, "readdir").mockImplementation(async (...args) => {
			const entries = await readdir(...args);
			return entries.toReversed();
		});

		await expect(hashOfAsync(fileSystem)).resolves.toBe(listed);
	});

	it("should be stable when nothing changes", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/RuntimeLib.lua", "-- v1");

		await expect(hashOfAsync(fileSystem)).resolves.toBe(await hashOfAsync(fileSystem));
	});

	it("should be stable when input reads finish in different orders", async ({ expect }) => {
		expect.assertions(1);

		await expect(hashWithDelayedReadAsync("/project/include/a.lua")).resolves.toBe(
			await hashWithDelayedReadAsync("/project/include/b.lua"),
		);
	});

	it("should change when a mounted directory's file content changes", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/RuntimeLib.lua", "-- v1");
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync("/project/include/RuntimeLib.lua", "-- v2");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should change when a file under an optional mount changes", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			DevPackages: { $path: { optional: "DevPackages" } },
		});
		volume.mkdirSync("/project/DevPackages", { recursive: true });
		volume.writeFileSync("/project/DevPackages/Jest.lua", "-- v1");
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync("/project/DevPackages/Jest.lua", "-- v2");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should change when a directly mounted file changes", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Lib: { $path: "include/RuntimeLib.lua" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/RuntimeLib.lua", "-- v1");
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync("/project/include/RuntimeLib.lua", "-- v2");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should hash a file nested several directories deep under a mount", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include/sub/deep", { recursive: true });
		volume.writeFileSync("/project/include/sub/deep/a.lua", "-- v1");
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync("/project/include/sub/deep/a.lua", "-- v2 is longer");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should read each real directory once when a symlink loops back into the mount", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include/sub", { recursive: true });
		volume.writeFileSync("/project/include/sub/a.lua", "a");
		volume.symlinkSync("/project/include/sub", "/project/include/sub/back");
		const readdir = vi.spyOn(fileSystem.promises, "readdir");

		await hashOfAsync(fileSystem);

		expect(readdir).toHaveBeenCalledTimes(2);
	});

	it("should read ordinary file stats once while walking a mounted directory", async ({
		expect,
	}) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/a.lua", "a");
		const stat = vi.spyOn(fileSystem.promises, "stat");

		await hashOfAsync(fileSystem);

		const fileStats = stat.mock.calls.filter(([filePath]) => {
			return filePath === "/project/include/a.lua";
		});

		expect(fileStats).toHaveLength(1);
	});

	it("should change when the rojo project file itself changes", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({ $className: "DataModel" });
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync(
			PROJECT,
			JSON.stringify({
				name: "test",
				tree: { $className: "DataModel", $ignoreUnknownInstances: true },
			}),
		);

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should change when an inlined nested project file changes", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Pkg: { $path: "pkg" },
		});
		volume.mkdirSync("/project/pkg", { recursive: true });
		volume.writeFileSync(
			"/project/pkg/default.project.json",
			JSON.stringify({ name: "pkg-a", tree: { $path: "src" } }),
		);
		volume.mkdirSync("/project/pkg/src", { recursive: true });
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync(
			"/project/pkg/default.project.json",
			JSON.stringify({ name: "pkg-b", tree: { $path: "src" } }),
		);

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should change when a file under an absolute mount changes", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Ext: { $path: "/external/out" },
		});
		volume.mkdirSync("/external/out", { recursive: true });
		volume.writeFileSync("/external/out/a.luau", "local a = 1");
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync("/external/out/a.luau", "local a = 2");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should exclude mounts that are or are nested under a luauRoot", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
			Nested: { $path: "out/nested" },
			Out: { $path: "out" },
		});
		volume.mkdirSync("/project/out/nested", { recursive: true });
		volume.writeFileSync("/project/out/a.luau", "local a = 1");
		volume.writeFileSync("/project/out/nested/b.luau", "local b = 1");
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/x.lua", "-- x");
		const before = await hashOfAsync(fileSystem, { luauRoots: ["out"] });

		volume.writeFileSync("/project/out/a.luau", "local a = 2");
		volume.writeFileSync("/project/out/nested/b.luau", "local b = 2");
		const afterLuauRootEdits = await hashOfAsync(fileSystem, { luauRoots: ["out"] });

		volume.writeFileSync("/project/include/x.lua", "-- changed");
		const afterIncludeEdit = await hashOfAsync(fileSystem, { luauRoots: ["out"] });

		expect(afterLuauRootEdits).toBe(before);
		expect(afterIncludeEdit).not.toBe(before);
	});

	it("should skip dot-prefixed entries inside a mount", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include/.cache", { recursive: true });
		volume.writeFileSync("/project/include/.cache/junk", "v1");
		volume.writeFileSync("/project/include/a.lua", "x");
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync("/project/include/.cache/junk", "v2");

		await expect(hashOfAsync(fileSystem)).resolves.toBe(before);
	});

	it("should drop mounts that do not exist on disk", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = writeProject({ $className: "DataModel", Ghost: { $path: "ghost" } });

		await expect(hashOfAsync(fileSystem)).resolves.toMatch(/^[a-f0-9]{64}$/);
	});

	it("should change when a file is moved with identical content", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/a.lua", "same");
		const before = await hashOfAsync(fileSystem);

		volume.unlinkSync("/project/include/a.lua");
		volume.writeFileSync("/project/include/b.lua", "same");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should hash a file reached through a symlinked directory", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.mkdirSync("/shared", { recursive: true });
		volume.writeFileSync("/shared/a.lua", "v1");
		volume.symlinkSync("/shared", "/project/include/linked");
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync("/shared/a.lua", "v2");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should hash a file a mount reaches only by following a symlink", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "linked" },
		});
		volume.mkdirSync("/shared/nested", { recursive: true });
		volume.writeFileSync("/shared/nested/a.lua", "v1");
		volume.mkdirSync("/project", { recursive: true });
		volume.symlinkSync("/shared", "/project/linked");
		const before = await hashOfAsync(fileSystem);

		volume.writeFileSync("/shared/nested/a.lua", "v2");

		await expect(hashOfAsync(fileSystem)).resolves.not.toBe(before);
	});

	it("should terminate on a symlink cycle", async ({ expect }) => {
		expect.assertions(1);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Inc: { $path: "include" },
		});
		volume.mkdirSync("/project/include", { recursive: true });
		volume.writeFileSync("/project/include/a.lua", "x");
		volume.symlinkSync("/project/include", "/project/include/loop");

		await expect(hashOfAsync(fileSystem)).resolves.toMatch(/^[a-f0-9]{64}$/);
	});

	describe("when the project file has no tree object", () => {
		it("should throw when the project is not a JSON object", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = writeRawProject('"just a string"');

			await expect(warningOfAsync(fileSystem, expect)).resolves.toMatch(
				/^Warning: could not hash rojo build inputs: Invalid Rojo project \/project\/default\.project\.json: /,
			);
		});

		it("should throw when the project is JSON null", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = writeRawProject("null");

			await expect(warningOfAsync(fileSystem, expect)).resolves.toMatch(
				/^Warning: could not hash rojo build inputs: Invalid Rojo project \/project\/default\.project\.json: /,
			);
		});

		it("should throw when the project is a JSON array", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = writeRawProject("[]");

			await expect(warningOfAsync(fileSystem, expect)).resolves.toMatch(
				/^Warning: could not hash rojo build inputs: Invalid Rojo project \/project\/default\.project\.json: /,
			);
		});

		it("should throw when tree is missing", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = writeRawProject('{ "name": "test" }');

			await expect(warningOfAsync(fileSystem, expect)).resolves.toMatch(
				/^Warning: could not hash rojo build inputs: Invalid Rojo project \/project\/default\.project\.json: /,
			);
		});

		it("should throw when tree is an array", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = writeRawProject('{ "name": "test", "tree": [] }');

			await expect(warningOfAsync(fileSystem, expect)).resolves.toMatch(
				/^Warning: could not hash rojo build inputs: Invalid Rojo project \/project\/default\.project\.json: /,
			);
		});
	});

	it("should pass over a luauRoot nested inside a mounted directory", async ({ expect }) => {
		expect.assertions(2);

		const { fileSystem, volume } = writeProject({
			$className: "DataModel",
			Out: { $path: "out" },
		});
		volume.mkdirSync("/project/out/modules/ecs", { recursive: true });
		volume.mkdirSync("/project/out/client", { recursive: true });
		volume.writeFileSync("/project/out/modules/ecs/world.luau", "-- v1");
		volume.writeFileSync("/project/out/client/button.luau", "-- v1");
		const before = await hashOfAsync(fileSystem, { luauRoots: ["out/modules/ecs"] });

		volume.writeFileSync("/project/out/modules/ecs/world.luau", "-- v2");

		await expect(hashOfAsync(fileSystem, { luauRoots: ["out/modules/ecs"] })).resolves.toBe(
			before,
		);

		volume.writeFileSync("/project/out/client/button.luau", "-- v2");

		await expect(hashOfAsync(fileSystem, { luauRoots: ["out/modules/ecs"] })).resolves.not.toBe(
			before,
		);
	});
});
