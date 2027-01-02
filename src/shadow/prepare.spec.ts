import type { MemoryVolume } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { fromAny } from "@total-typescript/shoehorn";

import { type } from "arktype";
import * as crypto from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import type { Except } from "type-fest";
import { it as baseIt, describe, vi } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import { writeAgedFile } from "#test/helpers/unit/aged-file.ts";
import { copyIgnoreHash as digestCopyIgnore } from "#test/helpers/unit/coverage-hash.ts";
import { rojoInputsHash } from "#test/helpers/unit/coverage-prepare-rojo-hash.ts";
import { stubBake } from "#test/helpers/unit/coverage-prepare-stub-bake.ts";
import {
	makeConfig,
	PROJECT_DIR,
	readingOutDirectory,
	seedFilesystem,
	seedInto,
} from "#test/helpers/unit/coverage-spec-prepare-seed.ts";
import {
	BUILD_MANIFEST_VERSION,
	INSTRUMENTER_VERSION,
	MANIFEST_VERSION,
} from "#test/helpers/unit/coverage-versions.ts";
import { movableClockCollector, tickingClockCollector } from "#test/helpers/unit/movable-clock.ts";
import { createResolvedConfig } from "#test/helpers/unit/resolved-config.ts";
import { writingRojoExec } from "#test/helpers/unit/rojo-exec.ts";
import { warmUp } from "#test/helpers/unit/warm-up.ts";
import type { ResolvedConfig } from "../config/resolved/resolved-config.ts";
import type { BuildManifestProject } from "../coverage-data/manifest/build-manifest.ts";
import type {
	CoverageManifest,
	InstrumentedFileRecord,
	NonInstrumentedFileRecord,
} from "../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { Instrumenter } from "../instrument/instrumenter.ts";
import type { ChildProcessRunner } from "../process/child-process.ts";
import type { PrepareCoverageResult } from "./prepare.ts";
import { prepareCoverageAsync, toCoverageArtifacts } from "./prepare.ts";
import type { ShadowBake, ShadowLayout } from "./spine.ts";

const DEFAULT_COPY_IGNORE_HASH = digestCopyIgnore(
	createResolvedConfig().coverageCopyIgnorePatterns,
);

const COVERED_FILE = "out-tsc/test/init.luau";
const UNCOVERED_FILE = "out-tsc/test/ui/button.luau";

function isoNow(): string {
	const now = new Date();
	return now.toISOString();
}

function readRojoProjectJson(volume: MemoryVolume): JSONValue {
	const parsed = JSON.parse(
		volume.readFileSync(".jest-roblox/place/synthesized.project.json", "utf-8"),
	);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error("Expected rojo project to be a JSON object");
	}

	return parsed;
}

function readNestedProperty(source: JSONValue, ...keys: Array<string>): JSONValue | undefined {
	let current: JSONValue | undefined = source;
	for (const key of keys) {
		if (current === null || typeof current !== "object" || Array.isArray(current)) {
			throw new Error(`Expected an object while reading "${keys.join(".")}"`);
		}

		current = current[key];
	}

	return current;
}

const noTsconfig = readingOutDirectory();

type ExecCallback = (cause: Error | null, stdout: string, stderr: string) => void;
type RojoExec = (
	file: string,
	args: Array<string>,
	options: object,
	callback: ExecCallback,
) => void;

interface WrittenManifest {
	buildId: string;
	luauRoots: Array<string>;
	rojoInputsHash?: string;
	version: number;
}

function setupMocks(volume: MemoryVolume, { outDir }: { outDir?: string } = {}) {
	const tsconfigReader = readingOutDirectory(outDir);
	const instrumenter = vi.fn<Instrumenter>().mockReturnValue({});

	const execFile = vi.fn<RojoExec>(
		writingRojoExec({ bytes: "rebuilt RBXL", fileSystem: volume }),
	);
	const childProcess: ChildProcessRunner = fromAny({ execFile });

	return { childProcess, execFile, instrumenter, tsconfigReader };
}

function seedPackageRoots(volume: MemoryVolume, secondRoot = "utils"): void {
	volume.mkdirSync("packages/core/out", { recursive: true });
	volume.mkdirSync(`packages/${secondRoot}/out`, { recursive: true });
	volume.mkdirSync(PROJECT_DIR, { recursive: true });
	volume.writeFileSync("packages/core/out/init.luau", "local a = 1");
	volume.writeFileSync(`packages/${secondRoot}/out/init.luau`, "local b = 2");
	volume.writeFileSync(
		path.join(PROJECT_DIR, "default.project.json"),
		JSON.stringify({
			name: "test",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: {
					core: { $path: "packages/core/out" },
					[secondRoot]: { $path: `packages/${secondRoot}/out` },
				},
			},
		}),
	);
}

async function prepareRootAsync(
	seams: Pick<ReturnType<typeof setupMocks>, "childProcess"> & {
		fileSystem: FileSystem;
		instrumenter?: Instrumenter;
	},
): Promise<PrepareCoverageResult> {
	return prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
		...seams,
		tsconfigReader: noTsconfig,
	});
}

function captureStderr(): () => string {
	let text = "";
	vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
		text += String(chunk);
		return true;
	});
	return () => text;
}

async function prepareSeededAsync() {
	const { fileSystem, volume } = seedFilesystem();
	const mocks = setupMocks(volume);
	const result = await prepareRootAsync({ ...mocks, fileSystem });

	return { ...mocks, fileSystem, result, volume };
}

function seedNarrowableRoot(volume: MemoryVolume): void {
	volume.mkdirSync(process.cwd(), { recursive: true });
	volume.writeFileSync(
		"default.project.json",
		JSON.stringify({
			name: "test",
			tree: { $className: "DataModel", ReplicatedStorage: { $path: "out" } },
		}),
	);
	volume.mkdirSync("out/modules/ecs", { recursive: true });
	volume.mkdirSync("out/client", { recursive: true });
	volume.writeFileSync("out/modules/ecs/world.luau", "local x = 1");
	volume.writeFileSync("out/modules/net.luau", "local x = 2");
	volume.writeFileSync("out/client/button.luau", "local x = 3");
	volume.writeFileSync("out/loose.luau", "local x = 4");
}

const bakeMounts = {
	server: "game.ServerScriptService",
	shared: "game.ReplicatedStorage",
};

function seedMultiMountRoot(volume: MemoryVolume): void {
	volume.mkdirSync(process.cwd(), { recursive: true });
	volume.writeFileSync(
		"default.project.json",
		JSON.stringify({
			name: "test",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: { $path: "out/shared" },
				ServerScriptService: { $path: "out/server" },
			},
		}),
	);

	for (const name of Object.keys(bakeMounts)) {
		volume.mkdirSync(`out/${name}`, { recursive: true });
		volume.writeFileSync(`out/${name}/init.luau`, `local ${name} = 1`);
	}
}

async function warmNarrowingAndBakeAsync(): Promise<void> {
	const narrowed = createMemoryFileSystem();
	seedNarrowableRoot(narrowed.volume);
	const narrowedConfig = makeConfig({
		collectCoverageFrom: ["**/ecs/**"],
		luauRoots: ["out"],
		rootDir: process.cwd(),
	});
	const narrowedSeams = {
		...setupMocks(narrowed.volume),
		fileSystem: narrowed.fileSystem,
		tsconfigReader: noTsconfig,
	};
	await prepareCoverageAsync(narrowedConfig, narrowedSeams);
	await prepareCoverageAsync(narrowedConfig, narrowedSeams);

	const baked = createMemoryFileSystem();
	seedMultiMountRoot(baked.volume);
	const bakedConfig = makeConfig({ luauRoots: ["out"], rootDir: process.cwd() });
	const bakedSeams = {
		...setupMocks(baked.volume),
		bake: stubBake(
			baked.fileSystem,
			Object.keys(bakeMounts).map((name) => `out/${name}`),
		),
		fileSystem: baked.fileSystem,
		tsconfigReader: noTsconfig,
	};
	await prepareCoverageAsync(bakedConfig, bakedSeams);
	await prepareCoverageAsync(bakedConfig, bakedSeams);
}

async function seedTwoRootsAsync() {
	const { fileSystem, volume } = createMemoryFileSystem();

	volume.mkdirSync("out-tsc/test", { recursive: true });
	volume.writeFileSync(COVERED_FILE, "local x = 1");
	volume.mkdirSync("out-tsc/vendor", { recursive: true });
	volume.writeFileSync("out-tsc/vendor/dep.luau", "local d = 1");
	volume.writeFileSync(
		"default.project.json",
		JSON.stringify({
			name: "test",
			tree: {
				$className: "DataModel",
				ReplicatedStorage: { $path: "out-tsc/test" },
				ServerScriptService: { $path: "out-tsc/vendor" },
			},
		}),
	);

	return { ...setupMocks(volume), fileSystem, volume };
}

function twoRootConfig(): ResolvedConfig {
	return makeConfig({
		collectCoverageFrom: [COVERED_FILE],
		luauRoots: ["out-tsc/test", "out-tsc/vendor"],
		rootDir: ".",
	});
}

async function prepareTwoRootsAsync() {
	const seeded = await seedTwoRootsAsync();
	const result = await prepareCoverageAsync(twoRootConfig(), {
		childProcess: seeded.childProcess,
		fileSystem: seeded.fileSystem,
		tsconfigReader: noTsconfig,
	});
	return { ...seeded, result };
}

function seedPreviousManifest(
	volume: MemoryVolume,
	manifest: Except<CoverageManifest, "buildId"> & { buildId?: string },
) {
	volume.mkdirSync(".jest-roblox/coverage", { recursive: true });
	volume.writeFileSync(
		".jest-roblox/coverage/coverage-manifest.json",
		JSON.stringify({
			buildId: "prev-build-id",
			copyIgnoreHash: DEFAULT_COPY_IGNORE_HASH,
			...manifest,
		}),
	);
}

function sha256(content: string): string {
	return crypto.createHash("sha256").update(content).digest("hex");
}

function makeFileRecord(
	overrides: Partial<InstrumentedFileRecord> & { key: string },
): InstrumentedFileRecord {
	return {
		branchCount: 0,
		coverageMapPath: overrides.key.replace(/\.luau$/, ".cov-map"),
		functionCount: 0,
		instrumentedLuauPath: `.jest-roblox/coverage/${overrides.key}`,
		originalLuauPath: overrides.key,
		sourceHash: sha256("local x = 1"),
		sourceMapPath: `${overrides.key}.map`,
		statementCount: 0,
		...overrides,
	};
}

function setupMemoryMocks() {
	const memory = createMemoryFileSystem();
	return { ...memory, ...setupMocks(memory.volume) };
}

function packageRecord({ name, source }: { name: string; source: string }): InstrumentedFileRecord {
	return makeFileRecord({
		key: `packages/${name}/out/init.luau`,
		coverageMapPath: `.jest-roblox/coverage/packages/${name}/out/init.cov-map`,
		instrumentedLuauPath: `.jest-roblox/coverage/packages/${name}/out/init.luau`,
		sourceHash: sha256(source),
	});
}

function writeShadowFiles(volume: MemoryVolume, records: Array<InstrumentedFileRecord>): void {
	for (const record of records) {
		volume.mkdirSync(path.posix.dirname(record.instrumentedLuauPath), {
			recursive: true,
		});
		volume.writeFileSync(record.instrumentedLuauPath, "-- instrumented");
		volume.writeFileSync(record.coverageMapPath, "{}");
	}
}

async function prepareNarrowedAsync() {
	const { fileSystem, volume } = createMemoryFileSystem();
	seedNarrowableRoot(volume);
	const mocks = setupMocks(volume);
	const config = makeConfig({
		collectCoverageFrom: ["**/ecs/**"],
		luauRoots: ["out"],
		rootDir: process.cwd(),
	});
	const result = await prepareCoverageAsync(config, {
		childProcess: mocks.childProcess,
		fileSystem,
		instrumenter: mocks.instrumenter,
		tsconfigReader: noTsconfig,
	});

	return { ...mocks, config, fileSystem, result, volume };
}

async function prepareMultiRootRunAsync() {
	const { childProcess, fileSystem, volume } = setupMemoryMocks();
	seedPackageRoots(volume);

	const coreRecord = packageRecord({ name: "core", source: "local a = 1" });
	const utilsRecord = packageRecord({ name: "utils", source: "local b = 2" });
	writeShadowFiles(volume, [coreRecord, utilsRecord]);

	volume.mkdirSync(".jest-roblox/place", { recursive: true });
	volume.writeFileSync(".jest-roblox/place/game.rbxl", "RBXL");

	seedPreviousManifest(volume, {
		files: {
			"packages/core/out/init.luau": coreRecord,
			"packages/utils/out/init.luau": utilsRecord,
		},
		generatedAt: isoNow(),
		instrumenterVersion: INSTRUMENTER_VERSION,
		luauRoots: ["packages/core/out", "packages/utils/out"],
		nonInstrumentedFiles: {},
		placeFilePath: ".jest-roblox/place/game.rbxl",
		rojoInputsHash: rojoInputsHash(fileSystem, {
			rojoProjectPath: path.join(PROJECT_DIR, "default.project.json"),
			rootDirectory: PROJECT_DIR,
		}),
		shadowDir: ".jest-roblox/coverage",
		version: MANIFEST_VERSION,
	});

	const config = makeConfig({ luauRoots: ["packages/core/out", "packages/utils/out"] });
	await prepareCoverageAsync(config, { childProcess, fileSystem, tsconfigReader: noTsconfig });

	return { childProcess, config, coreRecord, fileSystem, volume };
}

const it = baseIt
	.extend(
		"warm",
		{ auto: true, scope: "file" },
		warmUp(async () => {
			const { fileSystem, volume } = seedFilesystem();
			await prepareRootAsync({ childProcess: setupMocks(volume).childProcess, fileSystem });
			volume.mkdirSync("out-tsc/test/ui", { recursive: true });
			volume.writeFileSync(UNCOVERED_FILE, "local y = 2");
			const narrowed = makeConfig({
				collectCoverageFrom: [COVERED_FILE],
				luauRoots: ["out-tsc/test"],
			});
			const seams = { ...setupMocks(volume), fileSystem, tsconfigReader: noTsconfig };
			await prepareCoverageAsync(narrowed, seams);
			await prepareCoverageAsync(narrowed, seams);
			volume.writeFileSync(UNCOVERED_FILE, "local y = 3");
			await prepareCoverageAsync(narrowed, seams);
			await warmNarrowingAndBakeAsync();
		}),
	)
	.extend("twoRoots", { auto: true, scope: "file" }, prepareTwoRootsAsync)
	.extend("reusedTwoRoots", { auto: true, scope: "file" }, prepareTwoRootsAsync)
	.extend("editedTwoRoots", { auto: true, scope: "file" }, prepareTwoRootsAsync)
	.extend("multiRootIncremental", { auto: true, scope: "file" }, prepareMultiRootRunAsync)
	.extend("narrowed", { auto: true, scope: "file" }, prepareNarrowedAsync)
	.extend("refillableNarrowed", { auto: true, scope: "file" }, prepareNarrowedAsync);

function makeBake(run: ShadowBake["run"]): ShadowBake {
	return { isBakeOwned: () => false, run, stubMounts: () => [] };
}

const writtenManifestSchema = type({
	"+": "ignore",
	"buildId": "string",
	"luauRoots": "string[]",
	"rojoInputsHash?": "string",
	"version": "number",
}).as<WrittenManifest>();

function readCoverageManifestFile(volume: MemoryVolume, filePath: string): WrittenManifest {
	const manifest = writtenManifestSchema.assert(
		JSON.parse(volume.readFileSync(filePath, "utf-8")),
	);
	if (manifest.version !== MANIFEST_VERSION) {
		throw new Error(`unexpected manifest version ${String(manifest.version)}`);
	}

	return manifest;
}

describe("prepare", () => {
	describe(prepareCoverageAsync, () => {
		it.for([
			{ collectCoverageFrom: ["!**/*.client.*", "!**/*.server.*"], expected: ["init.luau"] },
			{
				collectCoverageFrom: undefined,
				expected: ["init.luau", "start.client.luau", "start.server.lua"],
			},
		])(
			"should select script instrumentation in single mode with include $collectCoverageFrom",
			async ({ collectCoverageFrom, expected }, { expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				const directory = "out-tsc/test";
				volume.writeFileSync(path.join(directory, "start.client.luau"), "local x = 2");
				volume.writeFileSync(path.join(directory, "start.server.lua"), "local x = 3");
				const mocks = setupMocks(volume);
				const result = await prepareCoverageAsync(
					makeConfig({
						collectCoverageFrom,
						coveragePathIgnorePatterns: [],
						luauRoots: [directory],
					}),
					{ childProcess: mocks.childProcess, fileSystem, tsconfigReader: noTsconfig },
				);
				const files = Object.keys(result.manifest.files);

				expect(files.map((file) => path.basename(file)).sort()).toStrictEqual(expected);
			},
		);

		describe("when resolving luauRoots", () => {
			it("should use config.luauRoots when provided", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess } = setupMocks(volume);
				const result = await prepareCoverageAsync(
					makeConfig({ luauRoots: ["out-tsc/test"] }),
					{
						childProcess,
						fileSystem,
						tsconfigReader: noTsconfig,
					},
				);

				expect(Object.keys(result.manifest.files)).toStrictEqual([COVERED_FILE]);
			});

			it("should warn on stderr for each explicit root that reports no coverage", async ({
				expect,
			}) => {
				expect.assertions(1);

				const rootDirectory = path.resolve("/elsewhere/pkg");
				const { fileSystem, volume } = createMemoryFileSystem({
					[path.join(rootDirectory, "default.project.json")]: JSON.stringify({
						name: "test",
						tree: { $className: "DataModel", ReplicatedStorage: { $path: "out" } },
					}),
					[path.join(rootDirectory, "lib/init.luau")]: "local y = 2",
					[path.join(rootDirectory, "out/init.luau")]: "local x = 1",
				});
				const { childProcess, instrumenter } = setupMocks(volume);
				const stderrText = captureStderr();

				await prepareCoverageAsync(
					makeConfig({
						luauRoots: ["out", ".", "lib"],
						rojoProject: path.join(rootDirectory, "default.project.json"),
						rootDir: rootDirectory,
					}),
					{ childProcess, fileSystem, instrumenter, tsconfigReader: noTsconfig },
				);

				expect(stderrText()).toBe(
					[
						'Warning: luauRoot "." is not a directory inside rootDir, so it reports no coverage.\n',
						'Warning: luauRoot "lib" does not correspond to any rojo $path mount, so it reports no coverage.\n',
					].join(""),
				);
			});

			it("should read, shadow and publish in rootDir when it is not the cwd", async ({
				expect,
			}) => {
				expect.assertions(3);

				const rootDirectory = path.resolve("/elsewhere/pkg");
				const { fileSystem, volume } = createMemoryFileSystem({
					[path.join(rootDirectory, "default.project.json")]: JSON.stringify({
						name: "test",
						tree: { $className: "DataModel", ReplicatedStorage: { $path: "out" } },
					}),
					[path.join(rootDirectory, "out/init.luau")]: "local x = 1",
				});
				const { childProcess } = setupMocks(volume);

				const result = await prepareCoverageAsync(
					makeConfig({
						luauRoots: ["out"],
						rojoProject: path.join(rootDirectory, "default.project.json"),
						rootDir: rootDirectory,
					}),
					{ childProcess, fileSystem, tsconfigReader: noTsconfig },
				);

				expect(Object.keys(result.manifest.files)).toStrictEqual([
					`${posixPath(rootDirectory)}/out/init.luau`,
				]);
				expect(
					volume.existsSync(
						path.join(rootDirectory, ".jest-roblox/coverage/coverage-manifest.json"),
					),
				).toBeTrue();
				expect(
					volume.existsSync(".jest-roblox/coverage/coverage-manifest.json"),
				).toBeFalse();
			});

			it("should auto-detect luauRoots from tsconfig outDir", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem({ luauRoot: "out" });
				const { childProcess, tsconfigReader } = setupMocks(volume, {
					outDir: "out",
				});
				const config = makeConfig();

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					tsconfigReader,
				});

				expect(Object.keys(result.manifest.files)).toStrictEqual(["out/init.luau"]);
			});

			it("should throw when luauRoots contains an absolute path", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem({ luauRoot: "/abs/out" });
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({ luauRoots: ["/abs/out"] });

				await expect(
					prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					}),
				).rejects.toThrowWithMessage(
					Error,
					"luauRoots must be relative paths, got absolute path. " +
						"Set a relative outDir in tsconfig or relative luauRoots in config.",
				);
			});

			it("should throw for a drive-letter root on any host", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem({ luauRoot: "D:/abs/out" });
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({ luauRoots: ["D:/abs/out"] });

				await expect(
					prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					}),
				).rejects.toThrowWithMessage(
					Error,
					"luauRoots must be relative paths, got absolute path. " +
						"Set a relative outDir in tsconfig or relative luauRoots in config.",
				);
			});

			it("should throw for a file-system root", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem({ luauRoot: "/" });
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({ luauRoots: ["/"] });

				await expect(
					prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					}),
				).rejects.toThrowWithMessage(
					Error,
					"luauRoots must be relative paths, got absolute path. " +
						"Set a relative outDir in tsconfig or relative luauRoots in config.",
				);
			});

			it("should throw for an absolute tsconfig outDir", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem({ luauRoot: "/abs/out" });
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig();

				await expect(
					prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: readingOutDirectory("/abs/out"),
					}),
				).rejects.toThrow(/luauRoots must be relative paths/);
			});

			it("should throw when luauRoots is not provided and tsconfig has no outDir", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig();

				await expect(
					prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					}),
				).rejects.toThrow(/Could not determine luauRoots/);
			});
		});

		describe("when preparing the shadow directory", () => {
			it("should wipe and recreate the shadow directory on each run", async ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				volume.mkdirSync(".jest-roblox/coverage/stale", { recursive: true });
				volume.writeFileSync(".jest-roblox/coverage/stale/old.txt", "stale");

				const { childProcess, instrumenter } = setupMocks(volume);
				await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(volume.existsSync(".jest-roblox/coverage/stale/old.txt")).toBeFalse();
				expect(volume.existsSync(".jest-roblox/coverage")).toBeTrue();
			});

			it("should write the synthesized project outside the shadow directory", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { volume } = await prepareSeededAsync();

				expect(volume.existsSync(".jest-roblox/coverage/default.project.json")).toBeFalse();
				expect(volume.existsSync(".jest-roblox/place/synthesized.project.json")).toBeTrue();
			});

			it("should build the place outside the shadow directory", async ({ expect }) => {
				expect.assertions(1);

				const { volume } = await prepareSeededAsync();

				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			it("should mirror every file the instrumenter never emits", async ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				volume.writeFileSync("out-tsc/test/init.spec.luau", "-- spec");
				volume.writeFileSync("out-tsc/test/init.meta.json", "{}");
				const { childProcess, instrumenter } = setupMocks(volume);
				await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(
					volume.readFileSync(
						".jest-roblox/coverage/out-tsc/test/init.spec.luau",
						"utf-8",
					),
				).toBe("-- spec");
				expect(
					volume.readFileSync(
						".jest-roblox/coverage/out-tsc/test/init.meta.json",
						"utf-8",
					),
				).toBe("{}");
			});

			it("should mirror an empty source directory on a cold run", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				volume.mkdirSync("out-tsc/test/empty", { recursive: true });
				const { childProcess, instrumenter } = setupMocks(volume);
				await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(volume.existsSync(".jest-roblox/coverage/out-tsc/test/empty")).toBeTrue();
			});

			it("should honour the ignore list when luauRoots carries a trailing slash", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				volume.writeFileSync("out-tsc/test/init.spec.luau", "-- spec");
				volume.writeFileSync("out-tsc/test/init.d.ts", "export {};");
				const { childProcess, instrumenter } = setupMocks(volume);

				const config = makeConfig({ luauRoots: ["out-tsc/test/"] });

				await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(
					volume.existsSync(".jest-roblox/coverage/out-tsc/test/init.spec.luau"),
				).toBeTrue();
				expect(
					volume.existsSync(".jest-roblox/coverage/out-tsc/test/init.d.ts"),
				).toBeFalse();
			});

			it("should record a trailing-slash root under one canonical spelling", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				volume.writeFileSync("out-tsc/test/init.spec.luau", "-- spec");
				const { childProcess, instrumenter } = setupMocks(volume);

				const config = makeConfig({ luauRoots: ["out-tsc/test/"] });

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(result.manifest.luauRoots).toStrictEqual(["out-tsc/test"]);
				expect(
					result.manifest.nonInstrumentedFiles["out-tsc/test/init.spec.luau"]!.shadowPath,
				).toBe(".jest-roblox/coverage/out-tsc/test/init.spec.luau");
			});

			it("should leave declaration artifacts out of the shadow directory", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				volume.writeFileSync("out-tsc/test/init.d.ts", "export {};");
				volume.writeFileSync("out-tsc/test/init.d.ts.map", "{}");
				volume.writeFileSync("out-tsc/test/init.luau.map", "{}");
				const { childProcess, instrumenter } = setupMocks(volume);
				const result = await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				const ignored = [
					"out-tsc/test/init.d.ts",
					"out-tsc/test/init.d.ts.map",
					"out-tsc/test/init.luau.map",
				];

				expect(
					ignored.filter((relativePath) => {
						return volume.existsSync(`.jest-roblox/coverage/${relativePath}`);
					}),
				).toStrictEqual([]);
				expect(Object.keys(result.manifest.nonInstrumentedFiles)).not.toIncludeAnyMembers(
					ignored,
				);
			});

			it("should keep an ignored directory out of the shadow on a cold run", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				volume.mkdirSync("out-tsc/test/vendor", { recursive: true });
				volume.writeFileSync("out-tsc/test/vendor/dep.meta.json", "{}");
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({
					coverageCopyIgnorePatterns: ["vendor", "vendor/**"],
					luauRoots: ["out-tsc/test"],
				});

				await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(volume.existsSync(".jest-roblox/coverage/out-tsc/test/vendor")).toBeFalse();
			});

			it("should mirror declaration artifacts when the ignore list is emptied", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				volume.writeFileSync("out-tsc/test/init.d.ts", "export {};");
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({
					coverageCopyIgnorePatterns: [],
					luauRoots: ["out-tsc/test"],
				});

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(
					volume.existsSync(".jest-roblox/coverage/out-tsc/test/init.d.ts"),
				).toBeTrue();
				expect(result.manifest.nonInstrumentedFiles).toHaveProperty(
					"out-tsc/test/init.d.ts",
				);
			});
		});

		describe("when rewriting and building the Rojo project", () => {
			it("should rewrite the Rojo project and invoke rojo build", async ({ expect }) => {
				expect.assertions(2);

				const { volume } = await prepareSeededAsync();

				expect(volume.existsSync(".jest-roblox/place/synthesized.project.json")).toBeTrue();
				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			it("should use config.rojoProject when provided", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem({
					rojoProject: "/custom.project.json",
				});
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({
					luauRoots: ["out-tsc/test"],
					rojoProject: "/custom.project.json",
				});

				await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(volume.existsSync(".jest-roblox/place/synthesized.project.json")).toBeTrue();
			});

			it("should auto-detect the Rojo project when not configured", async ({ expect }) => {
				expect.assertions(1);

				const { volume } = await prepareSeededAsync();

				expect(volume.existsSync(".jest-roblox/place/synthesized.project.json")).toBeTrue();
			});

			it("should build from a configured non-default project", async ({ expect }) => {
				expect.assertions(1);

				const rojoProject = path.join(PROJECT_DIR, "game.project.json");
				const { fileSystem, volume } = seedFilesystem({ rojoProject });
				const { childProcess, instrumenter } = setupMocks(volume);
				await prepareCoverageAsync(
					makeConfig({ luauRoots: ["out-tsc/test"], rojoProject }),
					{
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					},
				);

				expect(volume.existsSync(".jest-roblox/place/synthesized.project.json")).toBeTrue();
			});

			it("should throw when Rojo project has valid JSON but invalid schema", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				volume.writeFileSync(
					path.join(PROJECT_DIR, "default.project.json"),
					JSON.stringify({ invalid: true }),
				);
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({ luauRoots: ["out-tsc/test"] });

				await expect(
					prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					}),
				).rejects.toThrow(/Invalid Rojo project/);
			});

			it("should throw when no Rojo project is found", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				volume.mkdirSync(PROJECT_DIR, { recursive: true });
				volume.mkdirSync("out-tsc/test", { recursive: true });
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({ luauRoots: ["out-tsc/test"], rojoProject: undefined });

				await expect(
					prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					}),
				).rejects.toThrow(/No Rojo project found/);
			});
		});

		describe("when building the coverage place for the run-mode runner", () => {
			it("should enable LoadString so the studio-cli Run-mode runner's gate passes", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { volume } = await prepareSeededAsync();

				const written = readRojoProjectJson(volume);

				expect(
					readNestedProperty(
						written,
						"tree",
						"ServerScriptService",
						"$properties",
						"LoadStringEnabled",
					),
				).toBeTrue();
			});
		});

		describe("when computing $path entries for the rewritten project", () => {
			it("should express $path entries relative to the rewritten project's own directory", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const projectWithExternal = {
					name: "test",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							$path: "out-tsc/test/client",
						},
						ServerScriptService: {
							$path: "include",
						},
					},
				};

				volume.mkdirSync(".", { recursive: true });
				volume.mkdirSync("out-tsc/test", { recursive: true });
				volume.writeFileSync("out-tsc/test/init.luau", "local x = 1");
				volume.writeFileSync("default.project.json", JSON.stringify(projectWithExternal));

				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({ luauRoots: ["out-tsc/test"], rootDir: "." });

				await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				const written = readRojoProjectJson(volume);

				expect(readNestedProperty(written, "tree", "ReplicatedStorage", "$path")).toBe(
					"../coverage/out-tsc/test/client",
				);
				expect(readNestedProperty(written, "tree", "ServerScriptService", "$path")).toBe(
					"../../include",
				);
			});
		});

		describe("when rojoProject lives outside rootDir", () => {
			it("should redirect luauRoot against rootDir, not the rojo project's directory", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				const project = {
					name: "test",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: { $path: "../out" },
					},
				};

				volume.mkdirSync("config", { recursive: true });
				volume.mkdirSync("out", { recursive: true });
				volume.writeFileSync("out/init.luau", "local x = 1");
				volume.writeFileSync("config/dev.project.json", JSON.stringify(project));

				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({
					luauRoots: ["out"],
					rojoProject: "config/dev.project.json",
					rootDir: ".",
				});

				await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				const parsed = readRojoProjectJson(volume);

				expect(readNestedProperty(parsed, "tree", "ReplicatedStorage", "$path")).toBe(
					"../coverage/out",
				);
			});
		});

		describe("when Rojo project has nested project references", () => {
			it("should resolve nested .project.json refs before rewriting paths", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				const developmentProject = {
					name: "development",
					tree: {
						$className: "DataModel",
						ReplicatedStorage: {
							"uuid-generator": {
								$path: "default.project.json",
							},
						},
					},
				};
				const defaultProject = {
					name: "uuid-generator",
					tree: {
						$className: "Folder",
						$path: "src",
					},
				};

				volume.mkdirSync(PROJECT_DIR, { recursive: true });
				volume.mkdirSync("src", { recursive: true });
				volume.writeFileSync("src/init.luau", "local x = 1");
				volume.writeFileSync(
					path.join(PROJECT_DIR, "development.project.json"),
					JSON.stringify(developmentProject),
				);
				volume.writeFileSync(
					path.join(PROJECT_DIR, "default.project.json"),
					JSON.stringify(defaultProject),
				);

				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({
					luauRoots: ["src"],
					rojoProject: path.join(PROJECT_DIR, "development.project.json"),
				});

				await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				const written = readRojoProjectJson(volume);

				expect(
					readNestedProperty(
						written,
						"tree",
						"ReplicatedStorage",
						"uuid-generator",
						"$path",
					),
				).toBe("../coverage/src");
			});
		});

		describe("when returning results", () => {
			it("should return the manifest and placeFile path", async ({ expect }) => {
				expect.assertions(2);

				const { result } = await prepareSeededAsync();

				expect(result.manifest.luauRoots).toStrictEqual(["out-tsc/test"]);
				expect(result.placeFile).toContain("game.rbxl");
			});
		});

		describe("when resolving the build artifacts", () => {
			it("should return the coverage place, buildId, and rebuilt flag", async ({
				expect,
			}) => {
				expect.assertions(3);

				const { result } = await prepareSeededAsync();

				expect(result.buildId).toMatch(/^[0-9a-f-]{36}$/);
				expect(result.coveragePlace.hash).toMatch(/^[a-f0-9]{64}$/);
				expect(result.rebuilt).toBeTrue();
			});

			it("should omit an unavailable input digest from a rebuilt manifest", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess, instrumenter } = setupMocks(volume);
				vi.spyOn(fileSystem.promises, "readFile").mockRejectedValueOnce(
					new Error("temporary read failure"),
				);
				const result = await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(result.rebuilt).toBeTrue();
				expect(
					readCoverageManifestFile(
						volume,
						".jest-roblox/coverage/coverage-manifest.json",
					),
				).not.toHaveProperty("rojoInputsHash");
			});

			it("should report the place build apart from the instrumentation", async ({
				expect,
			}) => {
				expect.assertions(3);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess, execFile, instrumenter } = setupMocks(volume);
				const clock = movableClockCollector(1_000);
				const profile = vi.spyOn(clock.timing, "profileTimedAsync");

				execFile.mockImplementation(
					writingRojoExec({
						bytes: "RBXL",
						fileSystem: volume,
						onBuild: () => {
							clock.advance(250);
						},
					}),
				);
				const config = makeConfig({ luauRoots: ["out-tsc/test"] });

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					timing: clock.timing,
					tsconfigReader: noTsconfig,
				});

				expect(result.stagingMs).toBe(250);
				expect(result.instrumentMs).toBe(0);
				expect(profile.mock.calls.map(([name]) => name)).toIncludeAllMembers([
					"instrumentSources",
					"bakeCoveragePlace",
				]);
			});

			it("should share the buildId with the coverage manifest it wrote", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { result, volume } = await prepareSeededAsync();

				const coverage = readCoverageManifestFile(
					volume,
					".jest-roblox/coverage/coverage-manifest.json",
				);

				expect(result.buildId).toBe(coverage.buildId);
			});

			it("should record source hashes for the build manifest in the result", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess, instrumenter } = setupMocks(volume);
				instrumenter.mockImplementation((options) => {
					return {
						[`${options.luauRoot}/init.luau`]: {
							key: `${options.luauRoot}/init.luau`,
							branchCount: 0,
							coverageMapPath: `${options.luauRoot}/init.cov-map`,
							functionCount: 0,
							instrumentedLuauPath: `.jest-roblox/coverage/${options.luauRoot}/init.luau`,
							originalLuauPath: `${options.luauRoot}/init.luau`,
							sourceHash: "deadbeef",
							sourceMapPath: `${options.luauRoot}/init.luau.map`,
							statementCount: 0,
						},
					};
				});
				const result = await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(result.files["out-tsc/test/init.luau"]!.sourceHash).toBe("deadbeef");
			});

			it("should not write a build manifest (the entry point owns emission)", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { volume } = await prepareSeededAsync();

				expect(volume.existsSync(".jest-roblox/coverage/build-manifest.json")).toBeFalse();
			});

			it("should leave no coverage manifest when rojo build fails", async ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess, execFile, instrumenter } = setupMocks(volume);

				execFile.mockImplementation((...callArgs) => {
					callArgs[3](new Error("spawn failed"), "", "");
				});
				const config = makeConfig({ luauRoots: ["out-tsc/test"] });

				await expect(
					prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					}),
				).rejects.toThrow(/rojo build failed/);
				expect(
					volume.existsSync(".jest-roblox/coverage/coverage-manifest.json"),
				).toBeFalse();
			});
		});

		describe("when narrowing to the coverage universe", () => {
			async function seedTwoFilesAsync() {
				const { fileSystem, volume } = seedFilesystem();
				volume.mkdirSync("out-tsc/test/ui", { recursive: true });
				volume.writeFileSync(UNCOVERED_FILE, "local y = 2");
				return { ...setupMocks(volume), fileSystem, volume };
			}

			function narrowedConfig(): ResolvedConfig {
				return makeConfig({
					collectCoverageFrom: [COVERED_FILE],
					luauRoots: ["out-tsc/test"],
				});
			}

			it("should hold an out-of-universe file back from the instrumenter", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { childProcess, fileSystem } = await seedTwoFilesAsync();

				const result = await prepareCoverageAsync(narrowedConfig(), {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(Object.keys(result.manifest.files)).toStrictEqual([COVERED_FILE]);
			});

			it("should mirror an out-of-universe file into the shadow instead", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { childProcess, fileSystem, volume } = await seedTwoFilesAsync();

				const result = await prepareCoverageAsync(narrowedConfig(), {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(result.manifest.nonInstrumentedFiles).toHaveProperty(UNCOVERED_FILE);
				expect(volume.existsSync(`.jest-roblox/coverage/${UNCOVERED_FILE}`)).toBeTrue();
			});

			it("should leave a root the universe never touches out of the shadow", ({
				expect,
				twoRoots: { result, volume },
			}) => {
				expect.assertions(2);

				expect(result.manifest.luauRoots).toStrictEqual(["out-tsc/test"]);
				expect(volume.existsSync(".jest-roblox/coverage/out-tsc/vendor")).toBeFalse();
			});

			it("should keep a root with no shadow mounted on the source it already served", ({
				expect,
				twoRoots: { volume },
			}) => {
				expect.assertions(2);

				const written = readRojoProjectJson(volume);

				expect(readNestedProperty(written, "tree", "ReplicatedStorage", "$path")).toBe(
					"../coverage/out-tsc/test",
				);
				expect(readNestedProperty(written, "tree", "ServerScriptService", "$path")).toBe(
					"../../out-tsc/vendor",
				);
			});

			it("should reuse the place when nothing under either root changed", async ({
				expect,
				reusedTwoRoots: { childProcess, fileSystem },
			}) => {
				expect.assertions(1);

				const second = await prepareCoverageAsync(twoRootConfig(), {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(second.rebuilt).toBeFalse();
			});

			it("should rebuild when a file changes in a root the universe never touches", async ({
				editedTwoRoots: { childProcess, fileSystem, volume },
				expect,
			}) => {
				expect.assertions(1);

				volume.writeFileSync("out-tsc/vendor/dep.luau", "local d = 2");

				const second = await prepareCoverageAsync(twoRootConfig(), {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(second.rebuilt).toBeTrue();
			});

			it("should keep the shadow when the ignore list is what emptied the root", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { childProcess, fileSystem, volume } = await seedTwoFilesAsync();

				const result = await prepareCoverageAsync(
					makeConfig({
						collectCoverageFrom: [COVERED_FILE],
						coverageCopyIgnorePatterns: ["init.luau"],
						luauRoots: ["out-tsc/test"],
					}),
					{ childProcess, fileSystem, tsconfigReader: noTsconfig },
				);

				expect(volume.existsSync(`.jest-roblox/coverage/${COVERED_FILE}`)).toBeFalse();
				expect(result.manifest.nonInstrumentedFiles).toHaveProperty(UNCOVERED_FILE);
			});

			it("should instrument the whole root with explicitly unrestricted coverage", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { childProcess, fileSystem } = await seedTwoFilesAsync();

				const result = await prepareCoverageAsync(
					makeConfig({ luauRoots: ["out-tsc/test"] }),
					{
						childProcess,
						fileSystem,
						tsconfigReader: noTsconfig,
					},
				);

				expect(Object.keys(result.manifest.files).sort()).toStrictEqual(
					[COVERED_FILE, UNCOVERED_FILE].sort(),
				);
			});

			it("should instrument by the caller's universe in place of the coverage globs", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { childProcess, fileSystem } = await seedTwoFilesAsync();

				const result = await prepareCoverageAsync(narrowedConfig(), {
					childProcess,
					fileSystem,
					instrumentUniverse: {
						digest: "caller-universe",
						includes: (luauPath) => {
							return path.resolve(luauPath) === path.resolve(UNCOVERED_FILE);
						},
					},
					tsconfigReader: noTsconfig,
				});

				expect(Object.keys(result.manifest.files)).toStrictEqual([UNCOVERED_FILE]);
			});

			it("should rebuild cold when the coverage globs changed since the last run", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { childProcess, fileSystem, volume } = await seedTwoFilesAsync();
				volume.mkdirSync(".jest-roblox/coverage", { recursive: true });
				volume.writeFileSync(
					".jest-roblox/coverage/coverage-manifest.json",
					JSON.stringify({
						buildId: "prev-build-id",
						files: {},
						generatedAt: isoNow(),
						instrumenterVersion: INSTRUMENTER_VERSION,
						luauRoots: ["out-tsc/test"],
						nonInstrumentedFiles: {},
						shadowDir: ".jest-roblox/coverage",
						version: MANIFEST_VERSION,
					}),
				);

				const result = await prepareCoverageAsync(narrowedConfig(), {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(Object.keys(result.manifest.files)).toStrictEqual([COVERED_FILE]);
			});
		});

		describe("when running in incremental mode", () => {
			async function seedIncrementalScenarioAsync(
				fileSystem: FileSystem,
				{
					copyIgnoreHash = DEFAULT_COPY_IGNORE_HASH,
					fileContents = { "out-tsc/test/init.luau": "local x = 1" },
					previousFiles = {
						"out-tsc/test/init.luau": makeFileRecord({
							key: "out-tsc/test/init.luau",
						}),
					},
					previousInstrumenterVersion = INSTRUMENTER_VERSION,
					previousNonInstrumentedFiles = {},
					previousPlaceFilePath = ".jest-roblox/place/game.rbxl",
					volume,
				}: {
					copyIgnoreHash?: string;
					fileContents?: Record<string, string>;
					previousFiles?: Record<string, InstrumentedFileRecord>;
					previousInstrumenterVersion?: number;
					previousNonInstrumentedFiles?: Record<string, NonInstrumentedFileRecord>;
					previousPlaceFilePath?: string;
					volume: MemoryVolume;
				},
			) {
				seedInto(volume);

				for (const [filePath, content] of Object.entries(fileContents)) {
					const directory = filePath.substring(0, filePath.lastIndexOf("/"));
					volume.mkdirSync(directory, { recursive: true });
					volume.writeFileSync(filePath, content);
				}

				for (const record of Object.values(previousFiles)) {
					const shadowPath = record.instrumentedLuauPath;
					const directory = shadowPath.substring(0, shadowPath.lastIndexOf("/"));
					volume.mkdirSync(directory, { recursive: true });
					volume.writeFileSync(shadowPath, "-- instrumented");
					volume.writeFileSync(record.coverageMapPath, "{}");
				}

				for (const record of Object.values(previousNonInstrumentedFiles)) {
					const directory = record.shadowPath.substring(
						0,
						record.shadowPath.lastIndexOf("/"),
					);
					volume.mkdirSync(directory, { recursive: true });
					volume.writeFileSync(record.shadowPath, "-- old spec content");
				}

				if (previousPlaceFilePath) {
					volume.mkdirSync(path.dirname(previousPlaceFilePath), { recursive: true });
					volume.writeFileSync(previousPlaceFilePath, "RBXL");
				}

				seedPreviousManifest(volume, {
					copyIgnoreHash,
					files: previousFiles,
					generatedAt: isoNow(),
					instrumenterVersion: previousInstrumenterVersion,
					luauRoots: ["out-tsc/test"],
					nonInstrumentedFiles: previousNonInstrumentedFiles,
					placeFilePath: previousPlaceFilePath,
					rojoInputsHash: rojoInputsHash(fileSystem, {
						rojoProjectPath: path.join(PROJECT_DIR, "default.project.json"),
						rootDirectory: PROJECT_DIR,
					}),
					shadowDir: ".jest-roblox/coverage",
					version: MANIFEST_VERSION,
				});
			}

			async function seedCachedSpecAsync({
				fileSystem,
				specContent,
				volume,
			}: {
				fileSystem: FileSystem;
				specContent: string;
				volume: MemoryVolume;
			}): Promise<NonInstrumentedFileRecord> {
				const specRecord = {
					shadowPath: ".jest-roblox/coverage/out-tsc/test/init.spec.luau",
					sourceHash: sha256(specContent),
					sourcePath: "out-tsc/test/init.spec.luau",
				} satisfies NonInstrumentedFileRecord;
				await seedIncrementalScenarioAsync(fileSystem, {
					fileContents: {
						"out-tsc/test/init.luau": "local x = 1",
						"out-tsc/test/init.spec.luau": specContent,
					},
					previousNonInstrumentedFiles: { "out-tsc/test/init.spec.luau": specRecord },
					volume,
				});
				return specRecord;
			}

			async function seedDeletedFileScenarioAsync({
				fileSystem,
				volume,
			}: {
				fileSystem: FileSystem;
				volume: MemoryVolume;
			}): Promise<void> {
				await seedIncrementalScenarioAsync(fileSystem, {
					fileContents: {
						"out-tsc/test/deleted.luau": "local y = 1",
						"out-tsc/test/init.luau": "local x = 1",
					},
					previousFiles: {
						"out-tsc/test/deleted.luau": makeFileRecord({
							key: "out-tsc/test/deleted.luau",
							coverageMapPath: ".jest-roblox/coverage/out-tsc/test/deleted.cov-map",
							instrumentedLuauPath: ".jest-roblox/coverage/out-tsc/test/deleted.luau",
						}),
						"out-tsc/test/init.luau": makeFileRecord({ key: "out-tsc/test/init.luau" }),
					},
					volume,
				});
			}

			function writeValidBuildManifest(volume: MemoryVolume): void {
				volume.writeFileSync(
					".jest-roblox/coverage/build-manifest.json",
					JSON.stringify({
						buildId: "prev-build-id",
						coveragePlace: {
							hash: sha256("RBXL"),
							path: ".jest-roblox/place/game.rbxl",
						},
						files: {},
						generatedAt: isoNow(),
						projects: [],
						version: BUILD_MANIFEST_VERSION,
					}),
				);
			}

			it("should store sourceHash in each file record", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess, instrumenter } = setupMocks(volume);
				instrumenter.mockImplementation((options) => {
					return {
						[`${options.luauRoot}/init.luau`]: makeFileRecord({
							key: `${options.luauRoot}/init.luau`,
						}),
					};
				});
				const result = await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				const record = Object.values(result.manifest.files)[0];

				expect(record!.sourceHash).toMatch(/^[a-f0-9]{64}$/);
			});

			it("should include instrumenterVersion in manifest", async ({ expect }) => {
				expect.assertions(1);

				const { result } = await prepareSeededAsync();

				expect(result.manifest.instrumenterVersion).toBe(INSTRUMENTER_VERSION);
			});

			it("should include placeFilePath in manifest", async ({ expect }) => {
				expect.assertions(1);

				const { result } = await prepareSeededAsync();

				expect(result.manifest.placeFilePath).toContain("game.rbxl");
			});

			it("should carry forward records for unchanged files without calling instrumentRoot", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, { volume });
				await prepareRootAsync({ childProcess, fileSystem });

				const result = await prepareRootAsync({ childProcess, fileSystem });

				expect(
					volume.readFileSync(".jest-roblox/coverage/out-tsc/test/init.luau", "utf8"),
				).toBe("-- instrumented");
				expect(result.manifest.files["out-tsc/test/init.luau"]).toBeDefined();
			});

			it("should re-instrument files whose source hash changed", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, {
					fileContents: { "out-tsc/test/init.luau": "local x = 2" },
					volume,
				});

				const result = await prepareRootAsync({ childProcess, fileSystem });

				expect(result.manifest.files["out-tsc/test/init.luau"]!.sourceHash).toBe(
					sha256("local x = 2"),
				);
			});

			it("should instrument new files not in previous manifest", async ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, { volume });
				volume.writeFileSync("out-tsc/test/new.luau", "local y = 1");

				const result = await prepareRootAsync({ childProcess, fileSystem });

				expect(result.manifest.files["out-tsc/test/new.luau"]!.sourceHash).toBe(
					sha256("local y = 1"),
				);
				expect(
					volume.readFileSync(
						result.manifest.files["out-tsc/test/init.luau"]!.instrumentedLuauPath,
						"utf8",
					),
				).toBe("-- instrumented");
			});

			it("should remove deleted files from shadow dir and manifest", async ({ expect }) => {
				expect.assertions(2);

				const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

				await seedDeletedFileScenarioAsync({ fileSystem, volume });
				volume.unlinkSync("out-tsc/test/deleted.luau");

				const result = await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(result.manifest.files["out-tsc/test/deleted.luau"]).toBeUndefined();
				expect(
					volume.existsSync(".jest-roblox/coverage/out-tsc/test/deleted.luau"),
				).toBeFalse();
			});

			it("should handle cleanup when shadow files are already missing", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

				await seedDeletedFileScenarioAsync({ fileSystem, volume });
				volume.unlinkSync("out-tsc/test/deleted.luau");
				volume.unlinkSync(".jest-roblox/coverage/out-tsc/test/deleted.luau");
				volume.unlinkSync(".jest-roblox/coverage/out-tsc/test/deleted.cov-map");

				const result = await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(result.manifest.files["out-tsc/test/deleted.luau"]).toBeUndefined();
			});

			it("should rebuild when raw Rojo input changes normalize to the same synthesized tree", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess } = setupMocks(volume);
				const first = await prepareRootAsync({ childProcess, fileSystem });
				const projectFile = path.join(PROJECT_DIR, "default.project.json");
				volume.writeFileSync(projectFile, `${volume.readFileSync(projectFile, "utf8")}\n`);
				const second = await prepareRootAsync({ childProcess, fileSystem });

				expect(second.rebuilt).toBeTrue();
				expect(second.buildId).not.toBe(first.buildId);
			});

			it("should reuse when the original input digest is temporarily unavailable", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess } = setupMocks(volume);
				const first = await prepareRootAsync({ childProcess, fileSystem });
				vi.spyOn(fileSystem.promises, "readFile").mockRejectedValueOnce(
					new Error("temporary read failure"),
				);
				const second = await prepareRootAsync({ childProcess, fileSystem });

				expect(second.rebuilt).toBeFalse();
				expect(second.buildId).toBe(first.buildId);
			});

			it("should keep the build identity and timestamp on a no-change rerun", async ({
				expect,
			}) => {
				expect.assertions(4);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess } = setupMocks(volume);
				const first = await prepareRootAsync({ childProcess, fileSystem });
				const second = await prepareRootAsync({ childProcess, fileSystem });

				expect(first.rebuilt).toBeTrue();
				expect(second.rebuilt).toBeFalse();
				expect(second.buildId).toBe(first.buildId);
				expect(second.manifest.generatedAt).toBe(first.manifest.generatedAt);
			});

			it("should rebuild when no files changed but the prior place is missing on disk", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess, instrumenter } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, { volume });
				volume.unlinkSync(".jest-roblox/place/game.rbxl");

				await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			it("should rebuild when the prior place sits outside the place directory", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess, instrumenter } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, {
					previousPlaceFilePath: ".jest-roblox/coverage/game.rbxl",
					volume,
				});

				await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			it("should rebuild when the cached place bytes drift", async ({ expect }) => {
				expect.assertions(3);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess } = setupMocks(volume);
				const first = await prepareRootAsync({ childProcess, fileSystem });
				volume.writeFileSync(first.placeFile, "tampered place");
				const second = await prepareRootAsync({ childProcess, fileSystem });

				expect(second.rebuilt).toBeTrue();
				expect(second.buildId).not.toBe(first.buildId);
				expect(volume.readFileSync(second.placeFile, "utf8")).toBe("rebuilt RBXL");
			});

			it("should reuse the prior place when the build manifest validates", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess, instrumenter } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, { volume });
				writeValidBuildManifest(volume);
				await prepareRootAsync({ childProcess, fileSystem });

				await prepareRootAsync({ childProcess, fileSystem, instrumenter });

				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			it("should report the reuse gate as staging when nothing is rebuilt", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess, instrumenter } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, { volume });
				writeValidBuildManifest(volume);
				await prepareRootAsync({ childProcess, fileSystem });

				const config = makeConfig({ luauRoots: ["out-tsc/test"] });
				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					timing: tickingClockCollector(1_000, 5),
					tsconfigReader: noTsconfig,
				});

				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
				expect(result.stagingMs).toBeGreaterThan(0);
			});

			it("should instrument a new file while preserving the cached twin", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, { volume });
				volume.writeFileSync("out-tsc/test/new-module.luau", "local y = 2");

				const result = await prepareRootAsync({ childProcess, fileSystem });

				expect(
					volume.readFileSync(
						result.manifest.files["out-tsc/test/new-module.luau"]!.instrumentedLuauPath,
						"utf8",
					),
				).toContain("local y = 2");
				expect(
					volume.readFileSync(".jest-roblox/coverage/out-tsc/test/init.luau", "utf8"),
				).toBe("-- instrumented");
			});

			it("should discard a deleted file while preserving the cached twin", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, {
					fileContents: {
						"out-tsc/test/a.luau": "local a = 1",
						"out-tsc/test/b.luau": "local b = 1",
					},
					previousFiles: {
						"out-tsc/test/a.luau": makeFileRecord({
							key: "out-tsc/test/a.luau",
							sourceHash: sha256("local a = 1"),
						}),
						"out-tsc/test/b.luau": makeFileRecord({
							key: "out-tsc/test/b.luau",
							sourceHash: sha256("local b = 1"),
						}),
					},
					volume,
				});
				volume.unlinkSync("out-tsc/test/b.luau");

				const result = await prepareRootAsync({ childProcess, fileSystem });

				expect(
					volume.readFileSync(
						result.manifest.files["out-tsc/test/a.luau"]!.instrumentedLuauPath,
						"utf8",
					),
				).toContain("-- instrumented");
				expect(result.manifest.files).not.toHaveProperty("out-tsc/test/b.luau");
			});

			it("should still rebuild rojo when only non-instrumented file changed", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);

				const specRecord = {
					shadowPath: ".jest-roblox/coverage/out-tsc/test/init.spec.luau",
					sourceHash: sha256("-- old spec"),
					sourcePath: "out-tsc/test/init.spec.luau",
				} satisfies NonInstrumentedFileRecord;

				await seedIncrementalScenarioAsync(fileSystem, {
					previousNonInstrumentedFiles: { "out-tsc/test/init.spec.luau": specRecord },
					volume,
				});
				volume.writeFileSync("out-tsc/test/init.spec.luau", "-- new spec");

				await prepareRootAsync({ childProcess, fileSystem });

				expect(
					volume.readFileSync(".jest-roblox/coverage/out-tsc/test/init.luau", "utf8"),
				).toBe("-- instrumented");
				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			it("should wipe and re-instrument all when cache is disabled", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, { volume });

				const config = makeConfig({
					coverageCache: false,
					luauRoots: ["out-tsc/test"],
				});

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(
					volume.readFileSync(
						result.manifest.files[COVERED_FILE]!.instrumentedLuauPath,
						"utf8",
					),
				).toContain("local x = 1");
			});

			it("should wipe shadow directory when cache is disabled", async ({ expect }) => {
				expect.assertions(2);

				const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

				await seedIncrementalScenarioAsync(fileSystem, { volume });
				volume.writeFileSync(".jest-roblox/coverage/stale.txt", "stale");

				const config = makeConfig({
					coverageCache: false,
					luauRoots: ["out-tsc/test"],
				});

				await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(volume.existsSync(".jest-roblox/coverage/stale.txt")).toBeFalse();
				expect(volume.existsSync(".jest-roblox/coverage")).toBeTrue();
			});

			it("should handle luauRoots change between runs", async ({ expect }) => {
				expect.assertions(1);

				const { childProcess, fileSystem, volume } = setupMemoryMocks();
				await seedIncrementalScenarioAsync(fileSystem, { volume });
				volume.mkdirSync("packages/core/out", { recursive: true });
				volume.writeFileSync("packages/core/out/init.luau", "local z = 1");
				volume.writeFileSync(
					path.join(PROJECT_DIR, "default.project.json"),
					JSON.stringify({
						name: "test",
						tree: {
							$className: "DataModel",
							ReplicatedStorage: {
								core: { $path: "packages/core/out" },
								test: { $path: "out-tsc/test/client" },
							},
						},
					}),
				);
				const config = makeConfig({
					luauRoots: ["out-tsc/test", "packages/core/out"],
				});

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(
					volume.readFileSync(
						result.manifest.files["packages/core/out/init.luau"]!.instrumentedLuauPath,
						"utf8",
					),
				).toContain("local z = 1");
			});

			it("should fall back to full instrumentation when manifest JSON is malformed", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);
				const stderrText = captureStderr();

				seedInto(volume);
				volume.mkdirSync(".jest-roblox/coverage", { recursive: true });
				volume.writeFileSync(
					".jest-roblox/coverage/coverage-manifest.json",
					"not valid json{{{",
				);

				const result = await prepareCoverageAsync(
					makeConfig({ luauRoots: ["out-tsc/test"] }),
					{
						childProcess,
						fileSystem,
						tsconfigReader: noTsconfig,
					},
				);

				expect(
					volume.readFileSync(
						result.manifest.files[COVERED_FILE]!.instrumentedLuauPath,
						"utf8",
					),
				).toContain("local x = 1");
				expect(stderrText()).toContain(
					"Warning: Previous coverage manifest is malformed JSON (cache discarded)\n",
				);
			});

			it("should re-instrument all when instrumenterVersion differs", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);

				await seedIncrementalScenarioAsync(fileSystem, {
					previousInstrumenterVersion: INSTRUMENTER_VERSION - 1,
					volume,
				});

				const result = await prepareCoverageAsync(
					makeConfig({ luauRoots: ["out-tsc/test"] }),
					{
						childProcess,
						fileSystem,
						tsconfigReader: noTsconfig,
					},
				);

				expect(
					volume.readFileSync(
						result.manifest.files[COVERED_FILE]!.instrumentedLuauPath,
						"utf8",
					),
				).toContain("local x = 1");
			});

			it("should remove the maps an earlier instrumenter named as JSON modules", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();
				const { childProcess } = setupMocks(volume);
				const jsonMap = ".jest-roblox/coverage/out-tsc/test/init.cov-map.json";
				await seedIncrementalScenarioAsync(fileSystem, {
					previousFiles: {
						[COVERED_FILE]: makeFileRecord({
							key: COVERED_FILE,
							coverageMapPath: jsonMap,
						}),
					},
					previousInstrumenterVersion: 10,
					volume,
				});

				const { manifest } = await prepareCoverageAsync(
					makeConfig({ luauRoots: ["out-tsc/test"] }),
					{ childProcess, fileSystem, tsconfigReader: noTsconfig },
				);

				expect(volume.existsSync(jsonMap)).toBeFalse();
				expect(volume.existsSync(manifest.files[COVERED_FILE]!.coverageMapPath)).toBeTrue();
			});

			it("should re-instrument all when manifest file record lacks sourceHash", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				const { childProcess } = setupMocks(volume);
				const stderrText = captureStderr();

				seedInto(volume);
				volume.mkdirSync("out-tsc/test", { recursive: true });
				volume.writeFileSync("out-tsc/test/init.luau", "local x = 1");

				volume.mkdirSync(".jest-roblox/coverage", { recursive: true });
				volume.writeFileSync(
					".jest-roblox/coverage/coverage-manifest.json",
					JSON.stringify({
						buildId: "prev-build-id",
						files: {
							"out-tsc/test/init.luau": { key: "out-tsc/test/init.luau" },
						},
						generatedAt: isoNow(),
						instrumenterVersion: INSTRUMENTER_VERSION,
						luauRoots: ["out-tsc/test"],
						shadowDir: ".jest-roblox/coverage",
						version: MANIFEST_VERSION,
					}),
				);

				const result = await prepareCoverageAsync(
					makeConfig({ luauRoots: ["out-tsc/test"] }),
					{
						childProcess,
						fileSystem,
						tsconfigReader: noTsconfig,
					},
				);

				expect(
					volume.readFileSync(
						result.manifest.files[COVERED_FILE]!.instrumentedLuauPath,
						"utf8",
					),
				).toContain("local x = 1");
				expect(stderrText()).toContain(
					"Warning: Previous coverage manifest is invalid (cache discarded): ",
				);
			});

			it("should handle incremental mode across multiple luauRoots", async ({
				expect,
				multiRootIncremental: { childProcess, config, coreRecord, fileSystem, volume },
			}) => {
				expect.assertions(2);

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(volume.readFileSync(coreRecord.instrumentedLuauPath, "utf8")).toBe(
					"-- instrumented",
				);
				expect(result.rebuilt).toBeFalse();
			});

			it("should force rebuild when the bake reports a write on an incremental run", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess } = setupMocks(volume);
				await prepareRootAsync({ childProcess, fileSystem });
				const result = await prepareCoverageAsync(
					makeConfig({ luauRoots: ["out-tsc/test"] }),
					{
						bake: makeBake(() => true),
						childProcess,
						fileSystem,
						tsconfigReader: noTsconfig,
					},
				);

				expect(result.rebuilt).toBeTrue();
			});

			it("should force rebuild when the bake mounts a stub beside the shadow", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

				await seedIncrementalScenarioAsync(fileSystem, { volume });

				const config = makeConfig({ luauRoots: ["out-tsc/test"] });
				const bake = {
					...makeBake(() => false),
					stubMounts: () => {
						return [
							{
								absStubPath: "/cache/test/jest.config.luau",
								dataModelPath: "ReplicatedStorage",
							},
						];
					},
				} satisfies ShadowBake;

				await prepareCoverageAsync(config, {
					bake,
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			it("should not force rebuild when the bake writes nothing on an incremental run", async ({
				expect,
			}) => {
				expect.assertions(1);

				const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

				await seedIncrementalScenarioAsync(fileSystem, { volume });

				const config = makeConfig({ luauRoots: ["out-tsc/test"] });
				const run = vi.fn<ShadowBake["run"]>().mockReturnValue(false);

				await prepareCoverageAsync(config, {
					bake: makeBake(run),
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			describe("when tracking non-luauRoot rojo inputs", () => {
				const includeProject = {
					name: "test",
					tree: {
						$className: "DataModel",
						Inc: { $path: "include" },
						Src: { $path: "out-tsc/test/client" },
					},
				};

				async function seedIncludeScenarioAsync(
					fileSystem: FileSystem,
					volume: MemoryVolume,
				): Promise<void> {
					seedInto(volume);
					volume.writeFileSync(
						path.join(PROJECT_DIR, "default.project.json"),
						JSON.stringify(includeProject),
					);
					volume.mkdirSync(path.join(PROJECT_DIR, "include"), { recursive: true });
					volume.writeFileSync(path.join(PROJECT_DIR, "include/RuntimeLib.lua"), "-- v1");

					const record = makeFileRecord({ key: "out-tsc/test/init.luau" });
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/test", { recursive: true });
					volume.writeFileSync(record.instrumentedLuauPath, "-- instrumented");
					volume.writeFileSync(record.coverageMapPath, "{}");
					volume.mkdirSync(".jest-roblox/place", { recursive: true });
					volume.writeFileSync(".jest-roblox/place/game.rbxl", "RBXL");

					seedPreviousManifest(volume, {
						files: { "out-tsc/test/init.luau": record },
						generatedAt: isoNow(),
						instrumenterVersion: INSTRUMENTER_VERSION,
						luauRoots: ["out-tsc/test"],
						nonInstrumentedFiles: {},
						placeFilePath: ".jest-roblox/place/game.rbxl",
						rojoInputsHash: rojoInputsHash(fileSystem, {
							mountedFiles: [path.join(PROJECT_DIR, "include/RuntimeLib.lua")],
							rojoProjectPath: path.join(PROJECT_DIR, "default.project.json"),
							rootDirectory: PROJECT_DIR,
						}),
						shadowDir: ".jest-roblox/coverage",
						version: MANIFEST_VERSION,
					});
				}

				function seedValidBuildManifest(volume: MemoryVolume): void {
					writeValidBuildManifest(volume);
				}

				it("should rebuild when a non-luauRoot mount's file changes", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { fileSystem, volume } = createMemoryFileSystem();

					const { childProcess, instrumenter } = setupMocks(volume);
					await seedIncludeScenarioAsync(fileSystem, volume);
					await prepareRootAsync({ childProcess, fileSystem, instrumenter });
					volume.writeFileSync(path.join(PROJECT_DIR, "include/RuntimeLib.lua"), "-- v2");

					await prepareRootAsync({ childProcess, fileSystem, instrumenter });

					expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
						"rebuilt RBXL",
					);
				});

				it("should reuse the place and log when rojo inputs are unchanged", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { fileSystem, volume } = createMemoryFileSystem();

					const { childProcess, instrumenter } = setupMocks(volume);
					const stderrText = captureStderr();
					await seedIncludeScenarioAsync(fileSystem, volume);
					seedValidBuildManifest(volume);
					await prepareRootAsync({ childProcess, fileSystem });

					await prepareRootAsync({ childProcess, fileSystem, instrumenter });

					expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
						"rebuilt RBXL",
					);
					expect(stderrText()).toContain("Reusing cached coverage place");
				});

				it("should reject an invalid project even when a place is cached", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { fileSystem, volume } = createMemoryFileSystem();
					const { childProcess } = setupMocks(volume);
					await seedIncludeScenarioAsync(fileSystem, volume);
					await prepareRootAsync({ childProcess, fileSystem });
					volume.writeFileSync(
						path.join(PROJECT_DIR, "default.project.json"),
						"invalid json",
					);

					await expect(prepareRootAsync({ childProcess, fileSystem })).rejects.toThrow(
						"Failed to parse Rojo project",
					);
				});
			});

			describe("when syncing non-instrumented files", () => {
				it("should copy spec files to shadow dir on first run", async ({ expect }) => {
					expect.assertions(1);

					const { fileSystem, volume } = createMemoryFileSystem();

					seedInto(volume);
					volume.writeFileSync("out-tsc/test/init.spec.luau", "-- test code");
					const { childProcess, instrumenter } = setupMocks(volume);
					await prepareRootAsync({ childProcess, fileSystem, instrumenter });

					expect(
						volume.readFileSync(
							".jest-roblox/coverage/out-tsc/test/init.spec.luau",
							"utf-8",
						),
					).toBe("-- test code");
				});

				it("should update changed spec files during incremental run", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();
					await seedCachedSpecAsync({ fileSystem, specContent: "-- old test", volume });
					volume.writeFileSync("out-tsc/test/init.spec.luau", "-- new test");

					await prepareRootAsync({ childProcess, fileSystem, instrumenter });

					expect(
						volume.readFileSync(
							".jest-roblox/coverage/out-tsc/test/init.spec.luau",
							"utf-8",
						),
					).toBe("-- new test");
				});

				it("should skip unchanged spec files during incremental run", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();
					await seedCachedSpecAsync({
						fileSystem,
						specContent: "-- unchanged test",
						volume,
					});

					const result = await prepareRootAsync({
						childProcess,
						fileSystem,
						instrumenter,
					});

					expect(
						result.manifest.nonInstrumentedFiles["out-tsc/test/init.spec.luau"]!
							.sourceHash,
					).toBe(sha256("-- unchanged test"));
				});

				it("should detect deleted spec files and clean up shadow copies", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { fileSystem, volume } = createMemoryFileSystem();

					const specRecord = {
						shadowPath: ".jest-roblox/coverage/out-tsc/test/deleted.spec.luau",
						sourceHash: sha256("-- deleted test"),
						sourcePath: "out-tsc/test/deleted.spec.luau",
					} satisfies NonInstrumentedFileRecord;

					const { childProcess, instrumenter } = setupMocks(volume);
					instrumenter.mockReturnValue({});

					await seedIncrementalScenarioAsync(fileSystem, {
						previousNonInstrumentedFiles: {
							"out-tsc/test/deleted.spec.luau": specRecord,
						},
						volume,
					});

					const result = await prepareRootAsync({
						childProcess,
						fileSystem,
						instrumenter,
					});

					expect(
						result.manifest.nonInstrumentedFiles["out-tsc/test/deleted.spec.luau"],
					).toBeUndefined();
					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/deleted.spec.luau"),
					).toBeFalse();
				});

				it("should replace a shadow file whose source turned into a directory", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, {
						fileContents: {
							"out-tsc/test/data/value.json": "{}",
							"out-tsc/test/init.luau": "local x = 1",
						},
						volume,
					});
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/test/data",
						"-- stale file",
					);

					const result = await prepareCoverageAsync(
						makeConfig({ luauRoots: ["out-tsc/test"] }),
						{ childProcess, fileSystem, instrumenter, tsconfigReader: noTsconfig },
					);

					expect(
						volume.readFileSync(
							".jest-roblox/coverage/out-tsc/test/data/value.json",
							"utf-8",
						),
					).toBe("{}");
					expect(result.rebuilt).toBeTrue();
				});

				it("should replace a shadow directory whose source turned into a file", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, {
						fileContents: {
							"out-tsc/test/data.json": "{}",
							"out-tsc/test/init.luau": "local x = 1",
						},
						volume,
					});
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/test/data.json", {
						recursive: true,
					});
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/test/data.json/value.json",
						"{}",
					);

					const result = await prepareCoverageAsync(
						makeConfig({ luauRoots: ["out-tsc/test"] }),
						{ childProcess, fileSystem, instrumenter, tsconfigReader: noTsconfig },
					);

					expect(
						volume.readFileSync(
							".jest-roblox/coverage/out-tsc/test/data.json",
							"utf-8",
						),
					).toBe("{}");
					expect(result.rebuilt).toBeTrue();
				});

				it("should re-copy when the recorded shadow path became a directory", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();
					const specRecord = await seedCachedSpecAsync({
						fileSystem,
						specContent: "-- spec",
						volume,
					});
					volume.rmSync(specRecord.shadowPath);
					volume.mkdirSync(specRecord.shadowPath, { recursive: true });

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(volume.readFileSync(specRecord.shadowPath, "utf-8")).toBe("-- spec");
				});

				it("should re-instrument when the recorded twin became a directory", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					const twin = ".jest-roblox/coverage/out-tsc/test/init.luau";
					volume.rmSync(twin);
					volume.mkdirSync(twin, { recursive: true });

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						tsconfigReader: noTsconfig,
					});

					expect(volume.readFileSync(twin, "utf8")).toContain("__cov");
				});

				it("should remove orphaned non-luau files from the shadow when source is deleted", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/test/init.meta.json",
						'{"className":"Folder"}',
					);

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/init.meta.json"),
					).toBeFalse();
				});

				it("should keep and sync non-luau files whose source still exists", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, {
						fileContents: {
							"out-tsc/test/init.luau": "local x = 1",
							"out-tsc/test/init.meta.json": '{"className":"Folder"}',
						},
						volume,
					});

					const result = await prepareCoverageAsync(
						makeConfig({ luauRoots: ["out-tsc/test"] }),
						{ childProcess, fileSystem, instrumenter, tsconfigReader: noTsconfig },
					);

					expect(
						volume.readFileSync(
							".jest-roblox/coverage/out-tsc/test/init.meta.json",
							"utf-8",
						),
					).toBe('{"className":"Folder"}');
					expect(
						result.manifest.nonInstrumentedFiles["out-tsc/test/init.meta.json"],
					).toBeDefined();
				});

				it("should rebuild cold when the copy-ignore list changed since the manifest", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.writeFileSync("out-tsc/test/new.luau", "local fresh = 1");

					const result = await prepareCoverageAsync(
						makeConfig({
							coverageCopyIgnorePatterns: ["init.luau"],
							luauRoots: ["out-tsc/test"],
						}),
						{ childProcess, fileSystem, tsconfigReader: noTsconfig },
					);

					expect(result.manifest.files).not.toHaveProperty("out-tsc/test/init.luau");
					expect(
						volume.readFileSync(
							result.manifest.files["out-tsc/test/new.luau"]!.instrumentedLuauPath,
							"utf8",
						),
					).toContain("local fresh = 1");
				});

				it("should reuse the cache when the copy-ignore list only reorders", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					await prepareCoverageAsync(
						makeConfig({
							coverageCopyIgnorePatterns: [
								...createResolvedConfig().coverageCopyIgnorePatterns,
							].toReversed(),
							luauRoots: ["out-tsc/test"],
						}),
						{ childProcess, fileSystem, tsconfigReader: noTsconfig },
					);

					expect(
						volume.readFileSync(".jest-roblox/coverage/out-tsc/test/init.luau", "utf8"),
					).toBe("-- instrumented");
				});

				it("should keep a cov-map sidecar a user pattern would match", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, {
						copyIgnoreHash: digestCopyIgnore(["**/*.cov-map"]),
						volume,
					});
					volume.writeFileSync(".jest-roblox/coverage/out-tsc/test/init.cov-map", "{}");

					await prepareCoverageAsync(
						makeConfig({
							coverageCopyIgnorePatterns: ["**/*.cov-map"],
							luauRoots: ["out-tsc/test"],
						}),
						{ childProcess, fileSystem, instrumenter, tsconfigReader: noTsconfig },
					);

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/init.cov-map"),
					).toBeTrue();
				});

				it("should remove declaration artifacts an earlier run copied in", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, {
						fileContents: {
							"out-tsc/test/init.d.ts": "export {};",
							"out-tsc/test/init.d.ts.map": "{}",
							"out-tsc/test/init.luau": "local x = 1",
						},
						volume,
					});
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/test/init.d.ts",
						"export {};",
					);
					volume.writeFileSync(".jest-roblox/coverage/out-tsc/test/init.d.ts.map", "{}");

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/init.d.ts"),
					).toBeFalse();
					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/init.d.ts.map"),
					).toBeFalse();
				});

				it("should remove an orphaned cov-map sidecar when its base source is gone", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.writeFileSync(".jest-roblox/coverage/out-tsc/test/gone.cov-map", "{}");

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/gone.cov-map"),
					).toBeFalse();
				});

				it("should keep a cov-map sidecar whose base source still exists", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.writeFileSync(".jest-roblox/coverage/out-tsc/test/init.cov-map", "{}");

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/init.cov-map"),
					).toBeTrue();
				});

				it("should remove an orphaned shadow directory when its source directory is gone", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, {
						fileContents: {
							"out-tsc/test/dir.luau": "local x = 1",
							"out-tsc/test/init.luau": "local x = 1",
						},
						volume,
					});
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/test/dir", { recursive: true });
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/test/dir/init.luau",
						"-- stale",
					);

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/dir/init.luau"),
					).toBeFalse();
					expect(volume.existsSync(".jest-roblox/coverage/out-tsc/test/dir")).toBeFalse();
				});

				it("should collapse a nested orphaned shadow directory tree in one pass", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/test/a/b/c", {
						recursive: true,
					});
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/test/a/b/c/gone.luau",
						"-- stale",
					);

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(volume.existsSync(".jest-roblox/coverage/out-tsc/test/a")).toBeFalse();
				});

				it("should rebuild when an empty source directory appears on a warm run", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.mkdirSync("out-tsc/test/empty", { recursive: true });

					const result = await prepareCoverageAsync(
						makeConfig({ luauRoots: ["out-tsc/test"] }),
						{ childProcess, fileSystem, instrumenter, tsconfigReader: noTsconfig },
					);

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/empty"),
					).toBeTrue();
					expect(result.rebuilt).toBeTrue();
				});

				it("should keep an empty shadow directory whose source directory still exists", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.mkdirSync("out-tsc/test/empty", { recursive: true });
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/test/empty", {
						recursive: true,
					});

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/empty"),
					).toBeTrue();
				});

				it("should keep a skipped directory while its parent source survives", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, {
						fileContents: {
							"out-tsc/test/init.luau": "local x = 1",
							"out-tsc/test/vendor/keep.luau": "local x = 1",
						},
						volume,
					});
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/test/vendor/node_modules", {
						recursive: true,
					});
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/test/vendor/node_modules/dep.luau",
						"-- vendored",
					);

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						volume.existsSync(
							".jest-roblox/coverage/out-tsc/test/vendor/node_modules/dep.luau",
						),
					).toBeTrue();
				});

				it("should remove a skipped directory once its parent source is gone", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/test/vendor/node_modules", {
						recursive: true,
					});
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/test/vendor/node_modules/dep.luau",
						"-- vendored",
					);

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/vendor"),
					).toBeFalse();
				});

				it("should force a rebuild when an orphaned shadow directory is removed", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/test/gone", {
						recursive: true,
					});

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
						"rebuilt RBXL",
					);
				});

				it("should force a rebuild when an orphaned non-luau file is removed", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					volume.writeFileSync(".jest-roblox/coverage/out-tsc/test/init.meta.json", "{}");

					await prepareCoverageAsync(makeConfig({ luauRoots: ["out-tsc/test"] }), {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
						"rebuilt RBXL",
					);
				});

				it("should force a cold rebuild when a luauRoot is dropped from the set", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, { volume });
					const manifestPath = ".jest-roblox/coverage/coverage-manifest.json";
					const previous = readCoverageManifestFile(volume, manifestPath);
					previous.luauRoots = ["out-tsc/test", "out-tsc/extra"];
					volume.writeFileSync(manifestPath, JSON.stringify(previous));
					volume.mkdirSync(".jest-roblox/coverage/out-tsc/extra", { recursive: true });
					volume.writeFileSync(
						".jest-roblox/coverage/out-tsc/extra/stale.luau",
						"-- stale",
					);

					const result = await prepareCoverageAsync(
						makeConfig({ luauRoots: ["out-tsc/test"] }),
						{ childProcess, fileSystem, instrumenter, tsconfigReader: noTsconfig },
					);

					expect(result.rebuilt).toBeTrue();
					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/extra/stale.luau"),
					).toBeFalse();
				});

				it("should set changed=true when spec file changes (triggers rojo rebuild)", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();
					await seedCachedSpecAsync({ fileSystem, specContent: "-- old test", volume });
					volume.writeFileSync("out-tsc/test/init.spec.luau", "-- new test");

					await prepareRootAsync({ childProcess, fileSystem, instrumenter });

					expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
						"rebuilt RBXL",
					);
				});

				it("should track non-instrumented files in manifest", async ({ expect }) => {
					expect.assertions(2);

					const { fileSystem, volume } = createMemoryFileSystem();

					seedInto(volume);
					volume.writeFileSync("out-tsc/test/init.spec.luau", "-- test code");
					const { childProcess, instrumenter } = setupMocks(volume);
					const result = await prepareRootAsync({
						childProcess,
						fileSystem,
						instrumenter,
					});

					const record =
						result.manifest.nonInstrumentedFiles["out-tsc/test/init.spec.luau"];

					expect(record).toBeDefined();
					expect(record!.sourceHash).toBe(sha256("-- test code"));
				});

				it("should force cold rebuild when previous manifest lacks nonInstrumentedFiles", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { fileSystem, volume } = createMemoryFileSystem();

					const { childProcess } = setupMocks(volume);

					seedInto(volume);
					volume.mkdirSync("out-tsc/test", { recursive: true });
					volume.writeFileSync("out-tsc/test/init.luau", "local x = 1");

					volume.mkdirSync(".jest-roblox/coverage", { recursive: true });
					volume.writeFileSync(
						".jest-roblox/coverage/coverage-manifest.json",
						JSON.stringify({
							buildId: "prev-build-id",
							files: {
								"out-tsc/test/init.luau": makeFileRecord({
									key: "out-tsc/test/init.luau",
								}),
							},
							generatedAt: isoNow(),
							instrumenterVersion: INSTRUMENTER_VERSION,
							luauRoots: ["out-tsc/test"],
							shadowDir: ".jest-roblox/coverage",
							version: MANIFEST_VERSION,
						}),
					);

					const result = await prepareRootAsync({ childProcess, fileSystem });

					expect(
						volume.readFileSync(
							result.manifest.files["out-tsc/test/init.luau"]!.instrumentedLuauPath,
							"utf8",
						),
					).toContain("__cov");
				});

				it("should reuse the place when a deleted file's shadow copy is already gone", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { fileSystem, volume } = createMemoryFileSystem();

					const specRecord = {
						shadowPath: ".jest-roblox/coverage/out-tsc/test/gone.spec.luau",
						sourceHash: sha256("-- gone"),
						sourcePath: "out-tsc/test/gone.spec.luau",
					} satisfies NonInstrumentedFileRecord;

					const { childProcess, instrumenter } = setupMocks(volume);
					instrumenter.mockReturnValue({});

					await seedIncrementalScenarioAsync(fileSystem, {
						previousNonInstrumentedFiles: {
							"out-tsc/test/gone.spec.luau": specRecord,
						},
						volume,
					});
					volume.unlinkSync(".jest-roblox/coverage/out-tsc/test/gone.spec.luau");

					await prepareRootAsync({ childProcess, fileSystem, instrumenter });

					expect(
						volume.existsSync(".jest-roblox/coverage/out-tsc/test/gone.spec.luau"),
					).toBeFalse();
					expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
						"rebuilt RBXL",
					);
				});

				it("should discover spec files in subdirectories", async ({ expect }) => {
					expect.assertions(1);

					const { fileSystem, volume } = createMemoryFileSystem();

					seedInto(volume);
					volume.mkdirSync("out-tsc/test/sub", { recursive: true });
					volume.writeFileSync("out-tsc/test/sub/deep.spec.luau", "-- deep test");
					const { childProcess, instrumenter } = setupMocks(volume);
					const result = await prepareRootAsync({
						childProcess,
						fileSystem,
						instrumenter,
					});

					expect(
						result.manifest.nonInstrumentedFiles["out-tsc/test/sub/deep.spec.luau"],
					).toBeDefined();
				});

				it("should not prune non-instrumented files from other roots", async ({
					expect,
				}) => {
					expect.assertions(1);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					seedPackageRoots(volume);
					volume.writeFileSync("packages/core/out/init.spec.luau", "-- core spec");

					const coreRecord = packageRecord({ name: "core", source: "local a = 1" });
					const utilsRecord = packageRecord({ name: "utils", source: "local b = 2" });

					const coreSpecRecord = {
						shadowPath: ".jest-roblox/coverage/packages/core/out/init.spec.luau",
						sourceHash: sha256("-- core spec"),
						sourcePath: "packages/core/out/init.spec.luau",
					} satisfies NonInstrumentedFileRecord;

					writeShadowFiles(volume, [coreRecord, utilsRecord]);

					volume.mkdirSync(".jest-roblox/coverage/packages/core/out", {
						recursive: true,
					});
					volume.writeFileSync(coreSpecRecord.shadowPath, "-- core spec");
					volume.mkdirSync(".jest-roblox/place", { recursive: true });
					volume.writeFileSync(".jest-roblox/place/game.rbxl", "RBXL");

					seedPreviousManifest(volume, {
						files: {
							"packages/core/out/init.luau": coreRecord,
							"packages/utils/out/init.luau": utilsRecord,
						},
						generatedAt: isoNow(),
						instrumenterVersion: INSTRUMENTER_VERSION,
						luauRoots: ["packages/core/out", "packages/utils/out"],
						nonInstrumentedFiles: {
							"packages/core/out/init.spec.luau": coreSpecRecord,
						},
						placeFilePath: ".jest-roblox/place/game.rbxl",
						shadowDir: ".jest-roblox/coverage",
						version: MANIFEST_VERSION,
					});

					const config = makeConfig({
						luauRoots: ["packages/core/out", "packages/utils/out"],
					});

					const result = await prepareCoverageAsync(config, {
						childProcess,
						fileSystem,
						instrumenter,
						tsconfigReader: noTsconfig,
					});

					expect(
						result.manifest.nonInstrumentedFiles["packages/core/out/init.spec.luau"],
					).toBeDefined();
				});

				it("should skip node_modules and dot directories when discovering spec files", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { fileSystem, volume } = createMemoryFileSystem();

					seedInto(volume);
					volume.mkdirSync("out-tsc/test/node_modules", { recursive: true });
					volume.writeFileSync("out-tsc/test/node_modules/mod.spec.luau", "-- ignored");
					volume.mkdirSync("out-tsc/test/.hidden", { recursive: true });
					volume.writeFileSync("out-tsc/test/.hidden/secret.spec.luau", "-- ignored");
					const { childProcess, instrumenter } = setupMocks(volume);
					const result = await prepareRootAsync({
						childProcess,
						fileSystem,
						instrumenter,
					});

					expect(
						result.manifest.nonInstrumentedFiles[
							"out-tsc/test/node_modules/mod.spec.luau"
						],
					).toBeUndefined();
					expect(
						result.manifest.nonInstrumentedFiles[
							"out-tsc/test/.hidden/secret.spec.luau"
						],
					).toBeUndefined();
				});

				it("should handle file rename across categories (source to spec)", async ({
					expect,
				}) => {
					expect.assertions(2);

					const { childProcess, fileSystem, instrumenter, volume } = setupMemoryMocks();

					await seedIncrementalScenarioAsync(fileSystem, {
						fileContents: {
							"out-tsc/test/helper.spec.luau": "-- was a source file",
							"out-tsc/test/init.luau": "local x = 1",
						},
						volume,
					});

					const result = await prepareRootAsync({
						childProcess,
						fileSystem,
						instrumenter,
					});

					expect(
						result.manifest.nonInstrumentedFiles["out-tsc/test/helper.spec.luau"],
					).toBeDefined();
					expect(result.manifest.files["out-tsc/test/init.luau"]).toBeDefined();
				});
			});
		});

		describe("when a bake is provided", () => {
			it("should run the bake against the shadow layout", async ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({ luauRoots: ["out-tsc/test"] });
				function run(layout: ShadowLayout): boolean {
					volume.writeFileSync(path.join(layout.root, "baked.txt"), "baked content");
					return true;
				}

				await prepareCoverageAsync(config, {
					bake: makeBake(run),
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(volume.readFileSync(".jest-roblox/coverage/baked.txt", "utf8")).toBe(
					"baked content",
				);
				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});

			it("should report the callback as staging rather than as coverage", async ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = seedFilesystem();
				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({ luauRoots: ["out-tsc/test"] });
				const clock = movableClockCollector(1_000);
				const run = vi.fn<ShadowBake["run"]>(() => {
					clock.advance(90);
					return false;
				});

				const result = await prepareCoverageAsync(config, {
					bake: makeBake(run),
					childProcess,
					fileSystem,
					instrumenter,
					timing: clock.timing,
					tsconfigReader: noTsconfig,
				});

				expect(result.instrumentMs).toBe(0);
				expect(result.stagingMs).toBe(90);
			});

			it("should skip callback when not provided", async ({ expect }) => {
				expect.assertions(1);

				const { volume } = await prepareSeededAsync();

				expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
					"rebuilt RBXL",
				);
			});
		});

		describe("when using multiple roots", () => {
			it("should instrument each root separately", async ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				seedPackageRoots(volume, "test-utils");

				const { childProcess } = setupMocks(volume);
				const config = makeConfig({
					luauRoots: ["packages/core/out", "packages/test-utils/out"],
				});

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					tsconfigReader: noTsconfig,
				});

				expect(Object.keys(result.manifest.files)).toStrictEqual([
					"packages/core/out/init.luau",
					"packages/test-utils/out/init.luau",
				]);
				expect(
					volume.readFileSync(
						result.manifest.files["packages/test-utils/out/init.luau"]!
							.instrumentedLuauPath,
						"utf8",
					),
				).toContain("__cov");
			});

			it("should mirror each root into its own shadow directory", async ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = createMemoryFileSystem();

				seedPackageRoots(volume, "test-utils");
				volume.writeFileSync("packages/core/out/init.spec.luau", "local a = 1");
				volume.writeFileSync("packages/test-utils/out/init.spec.luau", "local b = 2");

				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({
					luauRoots: ["packages/core/out", "packages/test-utils/out"],
				});

				await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(
					volume.readFileSync(
						".jest-roblox/coverage/packages/core/out/init.spec.luau",
						"utf-8",
					),
				).toBe("local a = 1");
				expect(
					volume.readFileSync(
						".jest-roblox/coverage/packages/test-utils/out/init.spec.luau",
						"utf-8",
					),
				).toBe("local b = 2");
			});

			it("should write a single manifest with all roots", async ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = createMemoryFileSystem();

				seedPackageRoots(volume, "test-utils");

				const { childProcess, instrumenter } = setupMocks(volume);
				const config = makeConfig({
					luauRoots: ["packages/core/out", "packages/test-utils/out"],
				});

				const result = await prepareCoverageAsync(config, {
					childProcess,
					fileSystem,
					instrumenter,
					tsconfigReader: noTsconfig,
				});

				expect(result.manifest.luauRoots).toStrictEqual([
					"packages/core/out",
					"packages/test-utils/out",
				]);
			});
		});
	});

	describe(toCoverageArtifacts, () => {
		it("should project a prepare result and the caller's projects onto one record", async ({
			expect,
		}) => {
			expect.assertions(1);

			const result = {
				buildId: "build-7",
				coveragePlace: { hash: "cov-hash", path: ".jest-roblox/place/game.rbxl" },
				files: { "out/init.luau": { sourceHash: "h" } },
				instrumentMs: 0,
				manifest: fromAny({ generatedAt: "2026-07-25T00:00:00.000Z" }),
				placeFile: ".jest-roblox/place/game.rbxl",
				rebuilt: true,
				stagingMs: 0,
			} satisfies PrepareCoverageResult;
			const projects: Array<BuildManifestProject> = [
				{
					displayName: "client",
					projectDataModelPath: "ReplicatedStorage/client",
					setupFiles: [],
					setupFilesAfterEnv: [],
					testMatch: ["**/*.spec"],
				},
			];

			expect(toCoverageArtifacts(result, projects)).toStrictEqual({
				buildId: "build-7",
				coveragePlace: { hash: "cov-hash", path: ".jest-roblox/place/game.rbxl" },
				files: { "out/init.luau": { sourceHash: "h" } },
				generatedAt: "2026-07-25T00:00:00.000Z",
				projects,
				rebuilt: true,
			});
		});
	});

	describe("narrowing to the coverage universe", () => {
		it("should mirror only the subtrees the universe resolves to", async ({ expect }) => {
			expect.assertions(3);

			const { fileSystem, volume } = createMemoryFileSystem();

			seedNarrowableRoot(volume);
			volume.writeFileSync("out/modules/ecs/world.spec.luau", "-- spec");
			const { childProcess, instrumenter } = setupMocks(volume);
			const config = makeConfig({
				collectCoverageFrom: ["**/ecs/**"],
				luauRoots: ["out"],
				rootDir: process.cwd(),
			});

			await prepareCoverageAsync(config, {
				childProcess,
				fileSystem,
				instrumenter,
				tsconfigReader: noTsconfig,
			});

			expect(
				volume.existsSync(".jest-roblox/coverage/out/modules/ecs/world.spec.luau"),
			).toBeTrue();
			expect(volume.existsSync(".jest-roblox/coverage/out/client/button.luau")).toBeFalse();
			expect(volume.existsSync(".jest-roblox/coverage/out/modules/net.luau")).toBeFalse();
		});

		it("should carry each demoted level's loose files onto the spine", ({
			expect,
			narrowed: { result, volume },
		}) => {
			expect.assertions(3);

			expect(
				volume.existsSync(".jest-roblox/coverage/.spine/out/.self/loose.luau"),
			).toBeTrue();
			expect(
				volume.existsSync(".jest-roblox/coverage/.spine/out/modules/.self/net.luau"),
			).toBeTrue();
			expect(Object.keys(result.manifest.nonInstrumentedFiles)).toIncludeAllMembers([
				"out/loose.luau",
				"out/modules/net.luau",
			]);
		});

		it("should refill a spine leaf a warm run recorded elsewhere", async ({
			expect,
			refillableNarrowed: { childProcess, config, fileSystem, instrumenter, volume },
		}) => {
			expect.assertions(2);

			const mirrored = [
				{ name: "loose.luau", level: "out" },
				{ name: "net.luau", level: "out/modules" },
			];
			for (const { name, level } of mirrored) {
				const leaf = `.jest-roblox/coverage/.spine/${level}/.self`;
				volume.renameSync(
					`${leaf}/${name}`,
					`.jest-roblox/coverage/.spine/${level}/${name}`,
				);
				volume.rmdirSync(leaf);
			}

			const manifestPath = ".jest-roblox/coverage/coverage-manifest.json";
			volume.writeFileSync(
				manifestPath,
				String(volume.readFileSync(manifestPath)).replaceAll("/.self/", "/"),
			);

			const result = await prepareCoverageAsync(config, {
				childProcess,
				fileSystem,
				instrumenter,
				tsconfigReader: noTsconfig,
			});

			expect(
				volume.existsSync(".jest-roblox/coverage/.spine/out/.self/loose.luau"),
			).toBeTrue();
			expect(result.rebuilt).toBeTrue();
		});

		it("should record the narrowed roots in the manifest", ({
			expect,
			narrowed: { result },
		}) => {
			expect.assertions(1);

			expect(result.manifest.luauRoots).toStrictEqual(["out/modules/ecs"]);
		});

		it("should leave a mount the universe never reaches out of the shadow", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem();

			seedNarrowableRoot(volume);
			const { childProcess, instrumenter } = setupMocks(volume);
			const config = makeConfig({
				collectCoverageFrom: ["**/nothing-here/**"],
				luauRoots: ["out"],
				rootDir: process.cwd(),
			});

			const result = await prepareCoverageAsync(config, {
				childProcess,
				fileSystem,
				instrumenter,
				tsconfigReader: noTsconfig,
			});

			expect(result.manifest.luauRoots).toStrictEqual([]);
			expect(volume.existsSync(".jest-roblox/coverage/out")).toBeFalse();
		});

		it("should hand the bake the spine copy for a demoted directory", async ({ expect }) => {
			expect.assertions(2);

			const { fileSystem, volume } = createMemoryFileSystem();

			seedNarrowableRoot(volume);
			const { childProcess, instrumenter } = setupMocks(volume);
			const config = makeConfig({
				collectCoverageFrom: ["**/ecs/**"],
				luauRoots: ["out"],
				rootDir: process.cwd(),
			});
			const layouts: Array<ShadowLayout> = [];

			await prepareCoverageAsync(config, {
				bake: makeBake((layout) => {
					layouts.push(layout);
					return false;
				}),
				childProcess,
				fileSystem,
				instrumenter,
				tsconfigReader: noTsconfig,
			});

			expect(layouts[0]!.mountedDirectory("out")).toBe(
				".jest-roblox/coverage/.spine/out/.self",
			);
			expect(layouts[0]!.mountedDirectory("out/modules/ecs")).toBe(
				".jest-roblox/coverage/out/modules/ecs",
			);
		});
	});

	describe("when hashing the rojo build inputs", () => {
		it("should not re-read an unchanged mount on the next run", async ({ expect }) => {
			expect.assertions(1);

			const { fileSystem, volume } = seedFilesystem();
			volume.mkdirSync(path.join(PROJECT_DIR, "assets"), { recursive: true });
			writeAgedFile(fileSystem, path.join(PROJECT_DIR, "assets/model.txt"), "one");
			volume.writeFileSync(
				path.join(PROJECT_DIR, "default.project.json"),
				JSON.stringify({
					name: "test",
					tree: { $className: "DataModel", Assets: { $path: "assets" } },
				}),
			);
			const { childProcess, instrumenter } = setupMocks(volume);
			const config = makeConfig({ luauRoots: ["out-tsc/test"] });
			await prepareCoverageAsync(config, {
				childProcess,
				fileSystem,
				instrumenter,
				tsconfigReader: noTsconfig,
			});

			const readFile = vi.spyOn(fileSystem.promises, "readFile");
			await prepareCoverageAsync(config, {
				childProcess,
				fileSystem,
				instrumenter,
				tsconfigReader: noTsconfig,
			});

			expect(readFile.mock.calls.map(([file]) => file)).not.toContain(
				path.join(PROJECT_DIR, "assets/model.txt"),
			);
		});
	});

	describe("when a run bakes generated jest.config stubs into the shadow", () => {
		function stageBake(
			fileSystem: FileSystem,
			extraMounts: Record<string, string> = {},
		): {
			bake: ShadowBake;
			config: ResolvedConfig;
		} {
			const config = makeConfig({ luauRoots: ["out"], rootDir: process.cwd() });
			const names = Object.keys({ ...bakeMounts, ...extraMounts });
			return {
				bake: stubBake(
					fileSystem,
					names.map((name) => `out/${name}`),
				),
				config,
			};
		}

		function setupBakedRun(extraMounts: Record<string, string> = {}) {
			const { fileSystem, volume } = createMemoryFileSystem();
			seedMultiMountRoot(volume);
			const mocks = setupMocks(volume);
			const { bake, config } = stageBake(fileSystem, extraMounts);
			async function prepareAsync(): Promise<PrepareCoverageResult> {
				return prepareCoverageAsync(config, {
					bake,
					childProcess: mocks.childProcess,
					fileSystem,
					instrumenter: mocks.instrumenter,
					tsconfigReader: noTsconfig,
				});
			}

			return { ...mocks, bake, config, fileSystem, prepareAsync, volume };
		}

		const sharedStub = ".jest-roblox/coverage/out/shared/jest.config.luau";
		const absentStub = ".jest-roblox/coverage/out/absent/jest.config.luau";

		function refuseRemovalOf(volume: MemoryVolume, suffix: string): MemoryVolume["rmSync"] {
			return (target, options) => {
				if (typeof target === "string" && posixPath(target).endsWith(suffix)) {
					throw new Error("EBUSY");
				}

				volume.rmSync(target, options);
			};
		}

		it("should reuse the place on a no-change rerun", async ({ expect }) => {
			expect.assertions(3);

			const { prepareAsync, volume } = setupBakedRun();

			const first = await prepareAsync();

			const second = await prepareAsync();

			expect(second.rebuilt).toBeFalse();
			expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
				"rebuilt RBXL",
			);
			expect(second.buildId).toBe(first.buildId);
		});

		it("should reuse the place when a baked mount has no source directory", async ({
			expect,
		}) => {
			expect.assertions(3);

			const { prepareAsync, volume } = setupBakedRun({ absent: "game.Workspace" });

			const first = await prepareAsync();

			const second = await prepareAsync();

			expect(second.rebuilt).toBeFalse();
			expect(second.buildId).toBe(first.buildId);
			expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
				"rebuilt RBXL",
			);
		});

		it("should clear an orphan mount directory of all but the baked stub", async ({
			expect,
		}) => {
			expect.assertions(4);

			const { prepareAsync, volume } = setupBakedRun({ absent: "game.Workspace" });
			await prepareAsync();

			volume.mkdirSync(".jest-roblox/coverage/out/absent/stale", { recursive: true });
			volume.writeFileSync(
				".jest-roblox/coverage/out/absent/stale/old.luau",
				"local old = 1",
			);
			volume.writeFileSync(".jest-roblox/coverage/out/absent/loose.luau", "local loose = 1");
			const second = await prepareAsync();

			expect(volume.existsSync(absentStub)).toBeTrue();
			expect(volume.existsSync(".jest-roblox/coverage/out/absent/loose.luau")).toBeFalse();
			expect(volume.existsSync(".jest-roblox/coverage/out/absent/stale")).toBeFalse();
			expect(second.rebuilt).toBeTrue();
		});

		it("should rebuild when an empty leftover directory was all there was to sweep", async ({
			expect,
		}) => {
			expect.assertions(3);

			const { prepareAsync, volume } = setupBakedRun({ absent: "game.Workspace" });
			await prepareAsync();

			volume.mkdirSync(".jest-roblox/coverage/out/absent/hollow", { recursive: true });
			const second = await prepareAsync();

			expect(second.rebuilt).toBeTrue();
			expect(volume.existsSync(".jest-roblox/coverage/out/absent/hollow")).toBeFalse();
			expect(volume.existsSync(absentStub)).toBeTrue();
		});

		it("should report no rebuild when a leftover directory cannot be removed", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { fileSystem, prepareAsync, volume } = setupBakedRun({
				absent: "game.Workspace",
			});
			await prepareAsync();

			const hollow = ".jest-roblox/coverage/out/absent/hollow";
			volume.mkdirSync(hollow, { recursive: true });
			vi.spyOn(fileSystem, "rmSync").mockImplementation(
				refuseRemovalOf(volume, "out/absent/hollow"),
			);
			const second = await prepareAsync();

			expect(second.rebuilt).toBeFalse();
			expect(volume.existsSync(hollow)).toBeTrue();
		});

		it("should keep a baked stub nested under an orphan directory", async ({ expect }) => {
			expect.assertions(3);

			const { prepareAsync, volume } = setupBakedRun({
				"absent/deep": "game.Workspace",
			});

			await prepareAsync();

			const second = await prepareAsync();

			expect(second.rebuilt).toBeFalse();
			expect(volume.readFileSync(".jest-roblox/place/game.rbxl", "utf8")).toBe(
				"rebuilt RBXL",
			);
			expect(
				volume.existsSync(".jest-roblox/coverage/out/absent/deep/jest.config.luau"),
			).toBeTrue();
		});

		it("should sweep an orphan mount directory on a rerun that does not bake", async ({
			expect,
		}) => {
			expect.assertions(2);

			const { childProcess, config, fileSystem, instrumenter, prepareAsync, volume } =
				setupBakedRun({ absent: "game.Workspace" });

			await prepareAsync();
			const hasBaked = volume.existsSync(absentStub);
			await prepareCoverageAsync(config, {
				childProcess,
				fileSystem,
				instrumenter,
				tsconfigReader: noTsconfig,
			});

			expect(hasBaked).toBeTrue();
			expect(volume.existsSync(".jest-roblox/coverage/out/absent")).toBeFalse();
		});

		it("should sweep the stubs on a rerun that does not bake", async ({ expect }) => {
			expect.assertions(2);

			const { childProcess, config, fileSystem, instrumenter, prepareAsync, volume } =
				setupBakedRun();

			await prepareAsync();
			const hasBaked = volume.existsSync(sharedStub);
			await prepareCoverageAsync(config, {
				childProcess,
				fileSystem,
				instrumenter,
				tsconfigReader: noTsconfig,
			});

			expect(hasBaked).toBeTrue();
			expect(volume.existsSync(sharedStub)).toBeFalse();
		});
	});
});
