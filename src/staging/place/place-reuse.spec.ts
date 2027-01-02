import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import * as path from "node:path";
import process from "node:process";
import { setImmediate as yieldAsync } from "node:timers/promises";
import { describe, it, vi } from "vitest";

import { ageFile } from "#test/helpers/unit/aged-file.ts";
import { MANIFEST_VERSION } from "#test/helpers/unit/run-constants.ts";
import type { CoverageManifest } from "../../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../../file-system/file-system.ts";
import {
	computePlaceInputsKeyAsync,
	readPlaceReuseRecord,
	writePlaceReuseRecord,
} from "./place-reuse.ts";

const ROOT = "/cache";
const PROJECT_FILE = "/cache/synthesized.project.json";
const DIGEST_CACHE = "/cache/input-digests";

function project(paths: Record<string, string>): string {
	const tree: Record<string, unknown> = { $className: "DataModel" };
	for (const [name, mount] of Object.entries(paths)) {
		tree[name] = { $path: mount };
	}

	return JSON.stringify({ name: "synthesized", tree });
}

function manifest(overrides: Partial<CoverageManifest> = {}): CoverageManifest {
	return {
		buildId: "build-1",
		files: {},
		generatedAt: "2026-01-01T00:00:00.000Z",
		instrumenterVersion: 1,
		luauRoots: [],
		nonInstrumentedFiles: {},
		shadowDir: "/cache/shadow",
		version: MANIFEST_VERSION,
		...overrides,
	};
}

async function keyForAsync(
	fileSystem: FileSystem,
	{
		jestPatchesHash,
		manifests = [],
		projectJson = project({ Assets: "assets" }),
		shadowRoots = [],
		stagingVersions = [1],
	}: {
		jestPatchesHash?: string;
		manifests?: Array<CoverageManifest>;
		projectJson?: string;
		shadowRoots?: Array<string>;
		stagingVersions?: ReadonlyArray<number>;
	} = {},
) {
	return computePlaceInputsKeyAsync({
		digestCacheFile: DIGEST_CACHE,
		fileSystem,
		jestPatchesHash,
		manifests,
		projectFile: PROJECT_FILE,
		projectJson,
		shadowRoots,
		stagingVersions,
	});
}

describe("place-reuse", () => {
	describe(computePlaceInputsKeyAsync, () => {
		it("should not re-read a mount whose stat stood still", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem({ "/cache/assets/model.txt": "one" });

			ageFile(fileSystem, "/cache/assets/model.txt", 60);
			const first = await keyForAsync(fileSystem);

			const readFile = vi.spyOn(fileSystem.promises, "readFile");

			await expect(keyForAsync(fileSystem)).resolves.toBe(first);
			expect(readFile.mock.calls.map(([file]) => file)).not.toContain(
				"/cache/assets/model.txt",
			);
		});

		it("should report the same key when nothing changed", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem({ "/cache/assets/model.txt": "one" });

			const first = await keyForAsync(fileSystem);

			expect(first).toBeString();
			await expect(keyForAsync(fileSystem)).resolves.toBe(first);
		});

		it("should report a different key when a walked input changes", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem({
				"/cache/assets/model.txt": "one",
			});

			const before = await keyForAsync(fileSystem);

			volume.fromJSON({ "/cache/assets/model.txt": "two" });

			await expect(keyForAsync(fileSystem)).resolves.not.toBe(before);
		});

		it("should report a different key when an instrumented source hash changes", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			const before = await keyForAsync(fileSystem, {
				manifests: [manifest({ files: { "src/a.luau": fromAny({ sourceHash: "aaa" }) } })],
			});

			const after = await keyForAsync(fileSystem, {
				manifests: [manifest({ files: { "src/a.luau": fromAny({ sourceHash: "bbb" }) } })],
			});

			expect(after).not.toBe(before);
		});

		it("should report a different key when a file's declared origin changes", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();
			const [undeclared, native, generated] = await Promise.all(
				[undefined, { kind: "native" }, { kind: "generated", sourceHash: "1" }].map(
					async (origin) => {
						return keyForAsync(fileSystem, {
							manifests: [
								manifest({
									files: { "src/a.luau": fromAny({ origin, sourceHash: "aaa" }) },
								}),
							],
						});
					},
				),
			);

			expect(native).not.toBe(undeclared);
			expect(generated).not.toBe(native);
		});

		it("should report a different key when a non-instrumented source hash changes", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			const before = await keyForAsync(fileSystem, {
				manifests: [
					manifest({
						nonInstrumentedFiles: { "src/a.json": fromAny({ sourceHash: "aaa" }) },
					}),
				],
			});

			const after = await keyForAsync(fileSystem, {
				manifests: [
					manifest({
						nonInstrumentedFiles: { "src/a.json": fromAny({ sourceHash: "bbb" }) },
					}),
				],
			});

			expect(after).not.toBe(before);
		});

		it("should report a different key when the instrumenter version bumps", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			const before = await keyForAsync(fileSystem, {
				manifests: [manifest({ instrumenterVersion: 1 })],
			});

			await expect(
				keyForAsync(fileSystem, { manifests: [manifest({ instrumenterVersion: 2 })] }),
			).resolves.not.toBe(before);
		});

		it("should leave shadow roots out of the walk", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem({
				"/cache/shadow/a.luau": "one",
			});

			const shadowProject = project({ Shadow: "shadow" });
			const before = await keyForAsync(fileSystem, {
				projectJson: shadowProject,
				shadowRoots: ["shadow"],
			});

			volume.fromJSON({ "/cache/shadow/a.luau": "two" });

			await expect(
				keyForAsync(fileSystem, { projectJson: shadowProject, shadowRoots: ["shadow"] }),
			).resolves.toBe(before);
		});

		it("should key on the project text, not the file the project file names", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem();

			volume.fromJSON({ "/cache/assets/model.txt": "one" });

			await expect(keyForAsync(fileSystem)).resolves.toBeString();
		});

		it("should report a different key when the staging pass version bumps", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem();

			volume.fromJSON({ "/cache/assets/model.txt": "one" });

			const before = await keyForAsync(fileSystem, { stagingVersions: [1] });

			await expect(keyForAsync(fileSystem, { stagingVersions: [2] })).resolves.not.toBe(
				before,
			);
		});

		it("should report a different key for each Jest Patches state", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem();

			volume.fromJSON({ "/cache/assets/model.txt": "one" });

			const off = await keyForAsync(fileSystem);
			const on = await keyForAsync(fileSystem, { jestPatchesHash: "a" });

			expect(on).not.toBe(off);
			await expect(keyForAsync(fileSystem, { jestPatchesHash: "b" })).resolves.not.toBe(on);
		});

		it("should report a different key when two pass versions concatenate the same", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem();

			volume.fromJSON({ "/cache/assets/model.txt": "one" });

			const before = await keyForAsync(fileSystem, { stagingVersions: [1, 2] });

			await expect(keyForAsync(fileSystem, { stagingVersions: [12] })).resolves.not.toBe(
				before,
			);
		});

		it("should report the same key when the manifests arrive in a different order", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			const first = manifest({
				files: { "src/a.luau": fromAny({ sourceHash: "aaa" }) },
				shadowDir: "/cache/shadow-a",
			});

			const second = manifest({
				files: { "src/b.luau": fromAny({ sourceHash: "bbb" }) },
				shadowDir: "/cache/shadow-b",
			});

			await expect(keyForAsync(fileSystem, { manifests: [second, first] })).resolves.toBe(
				await keyForAsync(fileSystem, { manifests: [first, second] }),
			);
		});

		it("should report the same key for the same tree at two checkout paths", async ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({
				"/one/cache/assets/model.txt": "one",
				"/two/cache/assets/model.txt": "one",
			});

			async function keyAtAsync(checkout: string) {
				return computePlaceInputsKeyAsync({
					digestCacheFile: path.posix.join(checkout, "cache/input-digests"),
					fileSystem,
					jestPatchesHash: undefined,
					manifests: [],
					projectFile: path.posix.join(checkout, "cache/synthesized.project.json"),
					projectJson: project({ Assets: "assets" }),
					shadowRoots: [],
					stagingVersions: [1],
				});
			}

			await expect(keyAtAsync("/two")).resolves.toBe(await keyAtAsync("/one"));
		});

		it("should report undefined and warn when the project text cannot be parsed", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem } = createMemoryFileSystem();

			const warn = vi.spyOn(process.stderr, "write").mockReturnValue(true);

			await expect(
				keyForAsync(fileSystem, { projectJson: "{ not json" }),
			).resolves.toBeUndefined();

			expect(warn.mock.calls.flat().join("")).toContain("could not hash rojo build inputs");
		});

		it("should reach the event loop while it fingerprints the build inputs", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem, projectFile, projectJson } = stageInputs();
			let wasEventLoopReached = false;
			setImmediate(() => {
				wasEventLoopReached = true;
			});
			const key = await computePlaceInputsKeyAsync({
				digestCacheFile: path.join(path.dirname(projectFile), "input-digests"),
				fileSystem,
				jestPatchesHash: undefined,
				manifests: [],
				projectFile,
				projectJson,
				shadowRoots: [],
				stagingVersions: [MANIFEST_VERSION],
			});

			expect(key).toBeTypeOf("string");
			expect(wasEventLoopReached).toBeTrue();
		});
	});

	describe(readPlaceReuseRecord, () => {
		it("should round-trip a written record", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = createMemoryFileSystem();

			volume.mkdirSync(ROOT, { recursive: true });

			writePlaceReuseRecord({
				cacheFile: "/cache/place.json",
				fileSystem,
				record: { inputsKey: "key", placeHash: "hash" },
			});

			expect(readPlaceReuseRecord("/cache/place.json", fileSystem)).toStrictEqual({
				inputsKey: "key",
				placeHash: "hash",
			});
		});

		it("should report undefined when no record exists", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem();

			expect(readPlaceReuseRecord("/cache/missing.json", fileSystem)).toBeUndefined();
		});

		it("should report undefined for malformed json", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({ "/cache/place.json": "{ truncated" });

			expect(readPlaceReuseRecord("/cache/place.json", fileSystem)).toBeUndefined();
		});

		it("should report undefined when the record has the wrong shape", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = createMemoryFileSystem({
				"/cache/place.json": JSON.stringify({ inputsKey: 7 }),
			});

			expect(readPlaceReuseRecord("/cache/place.json", fileSystem)).toBeUndefined();
		});
	});
});

function stageInputs() {
	const root = path.resolve("place-reuse-loop");
	const projectFile = path.join(root, "synthesized.project.json");
	const projectJson = JSON.stringify({
		name: "synthesized",
		tree: { $className: "DataModel", ReplicatedStorage: { $path: "src" } },
	});
	const { fileSystem } = createMemoryFileSystem({
		[path.join(root, "src/a.luau")]: 'return "a"\n',
		[path.join(root, "src/b.luau")]: 'return "b"\n',
		[path.join(root, "src/c.luau")]: 'return "c"\n',
		[projectFile]: projectJson,
	});
	const readFile = fileSystem.promises.readFile.bind(fileSystem.promises);
	vi.spyOn(fileSystem.promises, "readFile").mockImplementation(async (...args) => {
		await yieldAsync();
		return readFile(...args);
	});
	return { fileSystem, projectFile, projectJson };
}
