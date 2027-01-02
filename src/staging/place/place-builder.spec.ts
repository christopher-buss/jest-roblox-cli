import type { MemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { PLACE_CONTENT_ID_NAME, PLACE_CONTENT_ID_SERVICE } from "@isentinel/roblox-runner";
import { fromAny } from "@total-typescript/shoehorn";

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import type { Mock } from "vitest";
import { describe, it, vi } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import { ageFile } from "#test/helpers/unit/aged-file.ts";
import { writingRojoExec } from "#test/helpers/unit/rojo-exec.ts";
import { poolKeyOf, staged, stagedProjectSchema } from "#test/helpers/unit/staged-project.ts";
import type { ChildProcessRunner } from "../../process/child-process.ts";
import type { PackageDescriptor, UnwrappedPackageDescriptor } from "../synthesizer/synthesizer.ts";
import {
	buildPlaceAsync,
	type BuildPlaceOptions,
	type PlaceReuseOptions,
} from "./place-builder.ts";

type ComputeInputsKey = NonNullable<PlaceReuseOptions["computeInputsKey"]>;

const PROJECT_FILE = path.resolve("/cache/synth.project.json");
const PLACE_FILE = "/out/game.rbxl";
const PLACE_BYTES = "RBXL-BYTES";
const PACKAGE_DIR = "/pkg";
const PACKAGE_PROJECT = `${PACKAGE_DIR}/default.project.json`;
const MOUNT_DIR = "/repo/out";
const STAGE_DIR = "/repo/staged";
const NO_WRAP_PROJECT = JSON.stringify({ name: "synth", tree: { $path: MOUNT_DIR } });
const STAGED_PACKAGE_PROJECT = JSON.stringify({
	name: "synth",
	tree: { $className: "DataModel", Staged: { $className: "Folder", $path: STAGE_DIR } },
});
const STAND_IN_XML = [
	'<roblox version="4">',
	'  <Item class="StarterGui" referent="0">',
	"    <Properties>",
	'      <string name="Name">Gui</string>',
	"    </Properties>",
	"  </Item>",
	"</roblox>",
].join("\n");

type ExecCallback = (cause: Error | null, stdout: string, stderr: string) => void;
type RojoExec = (
	file: string,
	args: Array<string>,
	options: object,
	callback: ExecCallback,
) => void;

interface Harness extends MemoryFileSystem {
	childProcess: ChildProcessRunner;
	execFile: Mock<RojoExec>;
}

function seed(files: Record<string, string>, bytes: string = PLACE_BYTES): Harness {
	const memory = createMemoryFileSystem(files);
	const execFile = vi.fn<RojoExec>(writingRojoExec({ bytes, fileSystem: memory.volume }));
	return { ...memory, childProcess: fromAny({ execFile }), execFile };
}

function writtenProject({ volume }: Harness): typeof stagedProjectSchema.infer {
	return stagedProjectSchema.assert(JSON.parse(volume.readFileSync(PROJECT_FILE, "utf8")));
}

function makeUnwrappedDescriptor(): UnwrappedPackageDescriptor {
	return {
		rojoProjectPath: PACKAGE_PROJECT,
	};
}

function makeDescriptor(): PackageDescriptor {
	return {
		name: "pkg",
		...makeUnwrappedDescriptor(),
	};
}

function sharedDescriptor(name: string): PackageDescriptor {
	return {
		name,
		rojoProjectPath: `/pkg-${name}/default.project.json`,
	};
}

function seedSharedPackages(mounted: Record<string, string>, bytes?: string): Harness {
	return seed(
		{
			[sharedDescriptor("a").rojoProjectPath]: STAGED_PACKAGE_PROJECT,
			[sharedDescriptor("b").rojoProjectPath]: STAGED_PACKAGE_PROJECT,
			...mounted,
		},
		bytes,
	);
}

const CACHE_FILE = "/cache/place-cache.json";

const DIGEST_CACHE_FILE = "/cache/input-digests";

describe("place-builder", () => {
	describe(buildPlaceAsync, () => {
		it("should return the built place path and its content hash", async ({ expect }) => {
			expect.assertions(1);

			const rojo = seed({ [PACKAGE_PROJECT]: NO_WRAP_PROJECT });

			const result = await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [makeUnwrappedDescriptor()],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
				wrap: false,
			});

			expect(result).toStrictEqual({
				artifact: {
					hash: createHash("sha256").update(Buffer.from(PLACE_BYTES)).digest("hex"),
					path: PLACE_FILE,
				},
				rebuilt: true,
			});
		});

		it("should stop before the build when jestPatches finds no Jest in the tree", async ({
			expect,
		}) => {
			expect.assertions(2);

			const rojo = seed({ [PACKAGE_PROJECT]: NO_WRAP_PROJECT });

			await expect(
				buildPlaceAsync({
					childProcess: rojo.childProcess,
					fileSystem: rojo.fileSystem,
					jestPatches: true,
					packages: [makeUnwrappedDescriptor()],
					placeFile: PLACE_FILE,
					projectFile: PROJECT_FILE,
					wrap: false,
				}),
			).rejects.toThrow(/^jestPatches: no folder named "expect"/);
			expect(rojo.execFile).not.toHaveBeenCalled();
		});

		it("should stamp the content id into the place and record it on the artifact", async ({
			expect,
		}) => {
			expect.assertions(2);

			const rojo = seed({ [PACKAGE_PROJECT]: NO_WRAP_PROJECT });

			const result = await buildPlaceAsync({
				childProcess: rojo.childProcess,
				contentId: "deadbeef",
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [makeUnwrappedDescriptor()],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
				wrap: false,
			});

			expect(writtenProject(rojo)).toMatchObject({
				tree: {
					[PLACE_CONTENT_ID_SERVICE]: {
						[PLACE_CONTENT_ID_NAME]: { $properties: { Value: "deadbeef" } },
					},
				},
			});
			expect(result.artifact.contentId).toBe("deadbeef");
		});

		it("should write the synthesized project to projectFile and build from it", async ({
			expect,
		}) => {
			expect.assertions(2);

			const rojo = seed({ [PACKAGE_PROJECT]: NO_WRAP_PROJECT });

			await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [makeUnwrappedDescriptor()],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
				wrap: false,
			});

			expect(writtenProject(rojo)).toMatchObject({ name: "synth" });
			expect(rojo.execFile).toHaveBeenCalledWith(
				"rojo",
				["build", PROJECT_FILE, "-o", PLACE_FILE],
				{ windowsHide: true },
				expect.any(Function),
			);
		});

		it("should write $path entries relative to the project file", async ({ expect }) => {
			expect.assertions(1);

			const rojo = seed({ [PACKAGE_PROJECT]: NO_WRAP_PROJECT });

			await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [makeUnwrappedDescriptor()],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
				wrap: false,
			});

			expect(writtenProject(rojo)).toMatchObject({
				tree: { $path: posixPath(path.relative("/cache", MOUNT_DIR)) },
			});
		});

		it("should count $path entries from the real folder of a linked project folder", async ({
			expect,
		}) => {
			expect.assertions(2);

			const rojo = seed({ [PACKAGE_PROJECT]: NO_WRAP_PROJECT });
			rojo.volume.mkdirSync("/private/var", { recursive: true });
			rojo.volume.symlinkSync("/private/var", "/var");

			await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [makeUnwrappedDescriptor()],
				placeFile: PLACE_FILE,
				projectFile: "/var/cache/synth.project.json",
				wrap: false,
			});

			const [, builtProject] = rojo.execFile.mock.calls[0]![1];

			expect(posixPath(builtProject!)).toEndWith("/private/var/cache/synth.project.json");
			expect(JSON.parse(rojo.volume.readFileSync(builtProject!, "utf8"))).toMatchObject({
				tree: { $path: "../../../repo/out" },
			});
		});

		it("should forward wrap and loadStringEnabled to synthesize", async ({ expect }) => {
			expect.assertions(2);

			const rojo = seed({ [PACKAGE_PROJECT]: NO_WRAP_PROJECT });

			await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				loadStringEnabled: true,
				packages: [makeUnwrappedDescriptor()],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
				wrap: false,
			});

			const project = writtenProject(rojo);

			expect(project).toMatchObject({
				tree: { ServerScriptService: { $properties: { LoadStringEnabled: true } } },
			});
			expect(project.tree).not.toHaveProperty("ServerStorage");
		});

		it("should create the place file's parent directory before building", async ({
			expect,
		}) => {
			expect.assertions(1);

			const rojo = seed({ [PACKAGE_PROJECT]: NO_WRAP_PROJECT });

			await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [makeUnwrappedDescriptor()],
				placeFile: "/fresh/nested/game.rbxl",
				projectFile: PROJECT_FILE,
				wrap: false,
			});

			expect(rojo.volume.existsSync("/fresh/nested/game.rbxl")).toBeTrue();
		});

		it("should build a mount two packages share once, under the shared pool", async ({
			expect,
		}) => {
			expect.assertions(3);

			const rojo = seedSharedPackages({ [`${STAGE_DIR}/shared.luau`]: "return {}" });

			await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [sharedDescriptor("a"), sharedDescriptor("b")],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
			});

			const project = writtenProject(rojo);
			const keys = Object.keys(staged(project, "__shared")!).filter(
				(key) => key !== "$className",
			);

			expect(keys).toHaveLength(1);
			expect(poolKeyOf(staged(project, "a", "Staged"))).toBe(keys[0]!);
			expect(poolKeyOf(staged(project, "b", "Staged"))).toBe(keys[0]!);
		});

		it("should demote a pinned mount two packages share for both of them", async ({
			expect,
		}) => {
			expect.assertions(1);

			const rojo = seedSharedPackages(
				{ [`${STAGE_DIR}/Gui.model.json`]: JSON.stringify({ ClassName: "StarterGui" }) },
				STAND_IN_XML,
			);

			await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [sharedDescriptor("a"), sharedDescriptor("b")],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
			});

			const pool = staged(writtenProject(rojo), "__shared");

			expect(JSON.stringify(pool)).toContain("pinned-shadow");
		});
	});

	describe("place reuse", () => {
		function seedBuild(): Harness {
			const rojo = seed({
				[`${MOUNT_DIR}/init.luau`]: "print('hi')",
				[PACKAGE_PROJECT]: NO_WRAP_PROJECT,
			});
			ageFile(rojo.fileSystem, `${MOUNT_DIR}/init.luau`, 60);
			return rojo;
		}

		async function buildAsync(rojo: Harness, wrap = false): ReturnType<typeof buildPlaceAsync> {
			const options = {
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
				reuse: {
					cacheFile: CACHE_FILE,
					digestCacheFile: DIGEST_CACHE_FILE,
					manifests: [],
					shadowRoots: [],
				},
			};

			return wrap
				? buildPlaceAsync({ ...options, packages: [makeDescriptor()], wrap })
				: buildPlaceAsync({ ...options, packages: [makeUnwrappedDescriptor()], wrap });
		}

		it("should not re-read an unchanged mount to decide on reuse", async ({ expect }) => {
			expect.assertions(1);

			const rojo = seedBuild();
			await buildAsync(rojo);

			const readFile = vi.spyOn(rojo.fileSystem.promises, "readFile");
			await buildAsync(rojo);

			expect(readFile.mock.calls.map(([file]) => file)).not.toContain(
				`${MOUNT_DIR}/init.luau`,
			);
		});

		it("should skip the rojo build when nothing changed", async ({ expect }) => {
			expect.assertions(4);

			const rojo = seedBuild();
			const first = await buildAsync(rojo);

			expect(rojo.execFile).toHaveBeenCalledExactlyOnceWith(
				"rojo",
				["build", PROJECT_FILE, "-o", PLACE_FILE],
				{ windowsHide: true },
				expect.any(Function),
			);

			const second = await buildAsync(rojo);

			expect(rojo.execFile).toHaveBeenCalledExactlyOnceWith(
				"rojo",
				["build", PROJECT_FILE, "-o", PLACE_FILE],
				{ windowsHide: true },
				expect.any(Function),
			);
			expect(first.rebuilt).toBeTrue();
			expect(second).toStrictEqual({ ...first, rebuilt: false });
		});

		it("should rebuild when a mounted input changed", async ({ expect }) => {
			expect.assertions(1);

			const rojo = seedBuild();
			await buildAsync(rojo);
			rojo.volume.writeFileSync(`${MOUNT_DIR}/init.luau`, "print('edited')");
			await buildAsync(rojo);

			expect(rojo.execFile).toHaveBeenCalledTimes(2);
		});

		it("should rebuild when the place file is gone", async ({ expect }) => {
			expect.assertions(1);

			const rojo = seedBuild();
			await buildAsync(rojo);
			rojo.volume.unlinkSync(PLACE_FILE);
			await buildAsync(rojo);

			expect(rojo.execFile).toHaveBeenCalledTimes(2);
		});

		it("should rebuild when the place no longer matches its recorded hash", async ({
			expect,
		}) => {
			expect.assertions(1);

			const rojo = seedBuild();
			await buildAsync(rojo);
			rojo.volume.writeFileSync(PLACE_FILE, "TRUNCATED");
			await buildAsync(rojo);

			expect(rojo.execFile).toHaveBeenCalledTimes(2);
		});

		it("should rebuild when the inputs cannot be hashed", async ({ expect }) => {
			expect.assertions(2);

			const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
			const rojo = seedBuild();
			rojo.volume.chmodSync(`${MOUNT_DIR}/init.luau`, 0o000);

			await buildAsync(rojo);
			await buildAsync(rojo);

			expect(write.mock.calls.map(String).join("")).toContain(
				"could not hash rojo build inputs",
			);
			expect(rojo.execFile).toHaveBeenCalledTimes(2);
		});

		it("should skip the pinned-mount pass when nothing changed", async ({ expect }) => {
			expect.assertions(2);

			const rojo = seed(
				{
					[`${STAGE_DIR}/Gui.model.json`]: JSON.stringify({ ClassName: "StarterGui" }),
					[PACKAGE_PROJECT]: STAGED_PACKAGE_PROJECT,
				},
				STAND_IN_XML,
			);

			await buildAsync(rojo, true);

			expect(rojo.execFile).toHaveBeenCalledTimes(2);

			await buildAsync(rojo, true);

			expect(rojo.execFile).toHaveBeenCalledTimes(2);
		});

		it("should fold the shared-pool pass version into the key", async ({ expect }) => {
			expect.assertions(1);

			const rojo = seedBuild();
			const computeInputsKey = vi.fn<ComputeInputsKey>(async () => "inputs-key");
			await buildPlaceAsync({
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [makeUnwrappedDescriptor()],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
				reuse: {
					cacheFile: CACHE_FILE,
					computeInputsKey,
					digestCacheFile: DIGEST_CACHE_FILE,
					manifests: [],
					shadowRoots: [],
				},
				wrap: false,
			});

			expect(computeInputsKey).toHaveBeenCalledExactlyOnceWith({
				digestCacheFile: DIGEST_CACHE_FILE,
				fileSystem: rojo.fileSystem,
				jestPatchesHash: undefined,
				manifests: [],
				projectFile: PROJECT_FILE,
				projectJson: JSON.stringify(
					{ name: "synth", tree: { $path: "../repo/out" } },
					undefined,
					2,
				),
				shadowRoots: [],
				stagingVersions: [expect.any(Number), expect.any(Number)],
			});
		});

		it("should build every time when no reuse cache is configured", async ({ expect }) => {
			expect.assertions(1);

			const rojo = seedBuild();
			const options = {
				childProcess: rojo.childProcess,
				fileSystem: rojo.fileSystem,
				jestPatches: false,
				packages: [makeUnwrappedDescriptor()],
				placeFile: PLACE_FILE,
				projectFile: PROJECT_FILE,
				wrap: false,
			} satisfies BuildPlaceOptions;
			await buildPlaceAsync(options);
			await buildPlaceAsync(options);

			expect(rojo.execFile).toHaveBeenCalledTimes(2);
		});
	});
});
