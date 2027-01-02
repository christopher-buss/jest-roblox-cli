import type { MemoryFileSystem, MemoryVolume } from "@isentinel/dev-vitest-utils";
import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";
import { loadLuauParser } from "@isentinel/luau-ast/parser";

import { type } from "arktype";
import process from "node:process";
import { describe, it, vi } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import type { CompiledFixture } from "#test/helpers/unit/authored-fixtures.ts";
import { AUTHORED_FIXTURES } from "#test/helpers/unit/authored-fixtures.ts";
import { clockTimingCollector } from "#test/helpers/unit/clock-timing-collector.ts";
import { copyIgnoreMatcher } from "#test/helpers/unit/coverage-copy-ignore.ts";
import { posixRoot } from "#test/helpers/unit/posix-root.ts";
import type { FileOrigin } from "../coverage-data/manifest/manifest.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import { nodeInstrumenter } from "./instrumenter.ts";

const LUAU_ROOT = posixRoot("/luau-root");

const DEFAULT_FILES = { "init.luau": "local x = 1\n" } satisfies Record<string, string>;

function callInstrumentWithDefaults(fileSystem: FileSystem) {
	return { files: nodeInstrumenter({ fileSystem, luauRoot: LUAU_ROOT, shadowDir: "/shadow" }) };
}

function readEmbeddedFileKey(volume: MemoryVolume, fileKey: string): string | undefined {
	const relativePath = fileKey.slice("/luau-root/".length);
	const instrumented = volume.readFileSync(`/shadow/${relativePath}`, "utf-8");
	return /local __cov_file_key = ("(?:[^"\\]|\\.)*")/.exec(instrumented)?.[1];
}

function setupFilesystem({
	files = DEFAULT_FILES,
	luauRoot = "/luau-root",
}: {
	files?: Record<string, string>;
	luauRoot?: string;
} = {}): MemoryFileSystem {
	return createMemoryFileSystem(
		Object.fromEntries(
			Object.entries(files).map(([relativePath, source]) => {
				return [`${luauRoot}/${relativePath}`, source];
			}),
		),
		process.cwd(),
	);
}

function instrumentGenerated(compiled: CompiledFixture) {
	const { fileSystem, volume } = createMemoryFileSystem(
		{
			"/luau-root/generated.luau": compiled.luau,
			"/luau-root/generated.luau.map": compiled.map,
			"src/generated.ts": compiled.source,
		},
		process.cwd(),
	);
	const origin = {
		kind: "generated",
		sourceHash: "1",
		sourceMapHash: "2",
		sourceMapPath: "/luau-root/generated.luau.map",
		sourcePath: "src/generated.ts",
	} satisfies FileOrigin;

	return {
		run: (timing = clockTimingCollector()) => {
			return nodeInstrumenter({
				fileSystem,
				luauRoot: LUAU_ROOT,
				origins: {
					declaredSourceOf: (fileKey) => {
						return fileKey.endsWith("generated.luau") ? "src/generated.ts" : undefined;
					},
					originOf: (fileKey) => {
						return fileKey.endsWith("generated.luau") ? origin : undefined;
					},
					relativePath: (fileKey) => fileKey,
				},
				shadowDir: "/shadow",
				timing,
			});
		},
		volume,
	};
}

const luauParser = loadLuauParser();

const coverageMapSchema = type({ "branchMap?": { "[string]": { locations: "unknown[]" } } });

function instrumentSource(source: string) {
	const { fileSystem, volume } = setupFilesystem({ files: { "module.luau": source } });
	const record = Object.values(
		nodeInstrumenter({ fileSystem, luauRoot: LUAU_ROOT, shadowDir: "/shadow" }),
	)[0]!;

	const coverageMap = coverageMapSchema.assert(
		JSON.parse(volume.readFileSync(record.coverageMapPath, "utf-8")),
	);
	const instrumented = volume.readFileSync(record.instrumentedLuauPath, "utf-8");
	const parsed = luauParser.parse(instrumented);

	return {
		branchArmCounts: Object.values(coverageMap.branchMap ?? {}).map((branch) => {
			return branch.locations.length;
		}),
		instrumented,
		parseFailure: parsed.ok ? undefined : parsed.errors.join("; "),
	};
}

describe("instrumenter", () => {
	describe(nodeInstrumenter, () => {
		describe("cross-machine join key", () => {
			it("should bake the manifest file key verbatim into the instrumented preamble", ({
				expect,
			}) => {
				expect.assertions(2);

				const { fileSystem, volume } = setupFilesystem({
					files: { "init.luau": "local x = 1\n", "shared/player.luau": "local y = 2\n" },
				});

				const files = nodeInstrumenter({
					fileSystem,
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
				});
				const keys = Object.keys(files);

				expect(Object.values(files).map((record) => record.key)).toStrictEqual(keys);
				expect(keys.map((key) => readEmbeddedFileKey(volume, key))).toStrictEqual(
					keys.map((key) => JSON.stringify(key)),
				);
			});
		});

		it("should record each source map against the source root, not the shadow", ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = setupFilesystem({ files: { "init.luau": "local x = 1\n" } });

			const files = nodeInstrumenter({
				fileSystem,
				luauRoot: LUAU_ROOT,
				shadowDir: "/shadow",
			});

			expect(Object.values(files).map((record) => record.sourceMapPath)).toStrictEqual([
				"/luau-root/init.luau.map",
			]);
		});

		it("should read the shadow root once when its path has a trailing separator", ({
			expect,
		}) => {
			expect.assertions(1);

			const { fileSystem } = setupFilesystem();
			const stat = vi.spyOn(fileSystem, "statSync");

			nodeInstrumenter({ fileSystem, luauRoot: LUAU_ROOT, shadowDir: "/shadow/" });

			expect(
				stat.mock.calls.filter(([file]) => /^\/shadow\/?$/.test(String(file))),
			).toHaveLength(1);
		});

		it("should instrument a root written with a ./ prefix", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = setupFilesystem({
				files: { "shared/player.luau": "local x = 1\n" },
				luauRoot: "out",
			});

			const files = nodeInstrumenter({
				fileSystem,
				luauRoot: posixRoot("./out"),
				shadowDir: "/shadow",
			});

			expect(Object.keys(files)).toStrictEqual(["out/shared/player.luau"]);
		});

		describe("when copy-ignored paths are provided", () => {
			it("should never instrument a path the shadow will not carry", ({ expect }) => {
				expect.assertions(1);

				const { fileSystem } = setupFilesystem({
					files: { "init.luau": "local x = 1\n", "vendor/dep.luau": "local y = 2\n" },
				});

				const files = nodeInstrumenter({
					fileSystem,
					isCopyIgnored: copyIgnoreMatcher(["vendor", "vendor/**"]),
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
				});

				expect(Object.keys(files)).toStrictEqual(["/luau-root/init.luau"]);
			});
		});

		describe("when skipFiles is provided", () => {
			it("should skip files listed in skipFiles", ({ expect }) => {
				expect.assertions(2);

				const { fileSystem } = setupFilesystem({
					files: { "init.luau": "local x = 1\n", "shared/player.luau": "local y = 2\n" },
				});

				const files = nodeInstrumenter({
					fileSystem,
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
					skipFiles: new Set(["shared/player.luau"]),
				});

				const keys = Object.keys(files);

				expect(keys).toContain("/luau-root/init.luau");
				expect(keys).not.toContain("/luau-root/shared/player.luau");
			});

			it("should not parse a skipped file at all", ({ expect }) => {
				expect.assertions(1);

				const { fileSystem } = setupFilesystem({
					files: { "broken.luau": "local = = =\n", "init.luau": "local x = 1\n" },
				});

				const files = nodeInstrumenter({
					fileSystem,
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
					skipFiles: new Set(["broken.luau"]),
				});

				expect(Object.keys(files)).toStrictEqual(["/luau-root/init.luau"]);
			});
		});

		it("should throw a contextual error for an unparseable file", ({ expect }) => {
			expect.assertions(1);

			const { fileSystem } = setupFilesystem({
				files: { "init.luau": "local =\nlocal =\n" },
			});

			expect(() => {
				nodeInstrumenter({
					fileSystem,
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
				});
			}).toThrowWithMessage(
				Error,
				"Failed to parse init.luau: " +
					"Expected identifier when parsing variable name, got '='; " +
					"Expected identifier when parsing expression, got 'local'; " +
					"Expected identifier when parsing variable name, got '='; " +
					"Expected identifier when parsing expression, got <eof>",
			);
		});

		describe("when the root includes spec, test, and snapshot files", () => {
			it("should exclude them from instrumentation", ({ expect }) => {
				expect.assertions(1);

				const { fileSystem } = setupFilesystem({
					files: {
						"__snapshots__/Button.spec.snap.luau": "return {}\n",
						"button.spec.luau": "return {}\n",
						"button.test.luau": "return {}\n",
						"init.luau": "local x = 1\n",
					},
				});

				const files = nodeInstrumenter({
					fileSystem,
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
				});

				expect(Object.keys(files)).toStrictEqual(["/luau-root/init.luau"]);
			});
		});

		describe("when several files share a shadow directory", () => {
			it("should create each directory once for the twin, not once per file", ({
				expect,
			}) => {
				expect.assertions(3);

				const { fileSystem, volume } = setupFilesystem({
					files: {
						"init.luau": "local x = 1\n",
						"shared/a.luau": "local a = 1\n",
						"shared/b.luau": "local b = 2\n",
						"shared/deep/c.luau": "local c = 3\n",
					},
				});

				const mkdirSpy = vi.spyOn(fileSystem, "mkdirSync");
				const statSpy = vi.spyOn(fileSystem, "statSync");

				nodeInstrumenter({
					fileSystem,
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
				});

				const directories = mkdirSpy.mock.calls.map(([directory]) => {
					return posixPath(String(directory));
				});

				expect(directories.toSorted()).toStrictEqual([
					"/shadow",
					"/shadow",
					"/shadow/shared",
					"/shadow/shared",
					"/shadow/shared",
					"/shadow/shared/deep",
					"/shadow/shared/deep",
				]);

				const shadowDirectories = new Set([
					"/shadow",
					"/shadow/shared",
					"/shadow/shared/deep",
				]);
				const directoryStats = statSpy.mock.calls
					.map(([directory]) => posixPath(String(directory)))
					.filter((directory) => shadowDirectories.has(directory));

				expect(directoryStats.toSorted()).toStrictEqual([
					"/shadow",
					"/shadow/shared",
					"/shadow/shared/deep",
				]);
				expect(
					["init", "shared/a", "shared/b", "shared/deep/c"].map((name) => {
						return volume.existsSync(`/shadow/${name}.luau`);
					}),
				).toStrictEqual([true, true, true, true]);
			});
		});

		describe("when instrumenting a single root", () => {
			it("should return file records without writing a manifest", ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = setupFilesystem();

				const files = nodeInstrumenter({
					fileSystem,
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
				});

				expect(Object.keys(files)).toStrictEqual(["/luau-root/init.luau"]);
				expect(volume.existsSync("/shadow/manifest.json")).toBeFalse();
			});
		});

		describe("when a timing profiler is supplied", () => {
			it("should record every step of the per-file pass", ({ expect }) => {
				expect.assertions(1);

				const { fileSystem } = setupFilesystem();

				const phases: Array<string> = [];
				const collector = clockTimingCollector();
				const timing = {
					...collector,
					profile: ((name, func) => {
						phases.push(name);
						return collector.profile(name, func);
					}) satisfies typeof collector.profile,
				};

				nodeInstrumenter({
					fileSystem,
					luauRoot: LUAU_ROOT,
					shadowDir: "/shadow",
					timing,
				});

				expect(phases).toStrictEqual([
					"discover-files",
					"read-source",
					"parse-ast",
					"collect-coverage",
					"probe-insert",
					"map-build",
					"write-shadow",
				]);
			});
		});

		describe("when the shadow holds an entry of the wrong type", () => {
			it("should replace a directory sitting on a twin's own path", ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = setupFilesystem();
				volume.mkdirSync("/shadow/init.luau", { recursive: true });
				volume.writeFileSync("/shadow/init.luau/stale.luau", "-- stale");

				nodeInstrumenter({ fileSystem, luauRoot: LUAU_ROOT, shadowDir: "/shadow" });

				expect(volume.readFileSync("/shadow/init.luau", "utf-8")).toContain(
					"__cov_file_key",
				);
			});

			it("should replace a file sitting on a directory above a twin", ({ expect }) => {
				expect.assertions(1);

				const { fileSystem, volume } = setupFilesystem({
					files: { "nested/init.luau": "local x = 1\n" },
				});
				volume.mkdirSync("/shadow", { recursive: true });
				volume.writeFileSync("/shadow/nested", "-- stale");

				nodeInstrumenter({ fileSystem, luauRoot: LUAU_ROOT, shadowDir: "/shadow" });

				expect(volume.readFileSync("/shadow/nested/init.luau", "utf-8")).toContain(
					"__cov_file_key",
				);
			});
		});
	});

	describe("nodeInstrumenter output", () => {
		describe("when processing discovered files", () => {
			it("should create file records for each discovered file", ({ expect }) => {
				expect.assertions(3);

				const { fileSystem } = setupFilesystem({
					files: { "init.luau": "local x = 1\n", "shared/player.luau": "local y = 2\n" },
				});

				const result = callInstrumentWithDefaults(fileSystem);

				const keys = Object.keys(result.files);

				expect(keys).toContain("/luau-root/init.luau");
				expect(keys).toContain("/luau-root/shared/player.luau");
				expect(keys).toHaveLength(2);
			});
		});

		describe("when writing output", () => {
			it("should write instrumented files to shadowDir preserving structure", ({
				expect,
			}) => {
				expect.assertions(1);

				const { fileSystem, volume } = setupFilesystem({
					files: { "shared/player.luau": "local y = 2\n" },
				});

				callInstrumentWithDefaults(fileSystem);

				expect(volume.existsSync("/shadow/shared/player.luau")).toBeTrue();
			});

			it("should include sourceHash in each file record", ({ expect }) => {
				expect.assertions(1);

				const { fileSystem } = setupFilesystem();

				const result = callInstrumentWithDefaults(fileSystem);

				const record = result.files["/luau-root/init.luau"];

				expect(record!.sourceHash).toMatch(/^[a-f0-9]{64}$/);
			});

			it("should emit manifest file records with correct metadata", ({ expect }) => {
				expect.assertions(3);

				const { fileSystem } = setupFilesystem({ files: { "init.luau": "local x = 1\n" } });

				const result = callInstrumentWithDefaults(fileSystem);

				expect(result.files["/luau-root/init.luau"]).toBeDefined();
				expect(result.files["/luau-root/init.luau"]!.statementCount).toBe(1);
				expect(result.files["/luau-root/init.luau"]!.key).toBe("/luau-root/init.luau");
			});

			it("should write covmap sidecar for each file", ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = setupFilesystem({
					files: { "init.luau": "local x = 1\n", "shared/player.luau": "local y = 2\n" },
				});

				callInstrumentWithDefaults(fileSystem);

				expect(volume.existsSync("/shadow/init.cov-map")).toBeTrue();
				expect(volume.existsSync("/shadow/shared/player.cov-map")).toBeTrue();
			});

			it("should write covmap sidecar without clobbering .lua source", ({ expect }) => {
				expect.assertions(2);

				const { fileSystem, volume } = setupFilesystem({
					files: { "RuntimeLib.lua": "local x = 1\n" },
				});

				callInstrumentWithDefaults(fileSystem);

				expect(volume.existsSync("/shadow/RuntimeLib.cov-map")).toBeTrue();
				expect(volume.readFileSync("/shadow/RuntimeLib.lua", "utf-8")).not.toStartWith("{");
			});
		});

		describe("when normalizing paths", () => {
			it("should normalize paths to POSIX format", ({ expect }) => {
				expect.assertions(3);

				const { fileSystem } = setupFilesystem({
					files: { "shared/player.luau": "local y = 2\n" },
				});

				const result = callInstrumentWithDefaults(fileSystem);

				for (const key of Object.keys(result.files)) {
					expect(key).not.toContain("\\");
				}

				const record = result.files["/luau-root/shared/player.luau"];

				expect(record!.originalLuauPath).not.toContain("\\");
				expect(record!.instrumentedLuauPath).not.toContain("\\");
			});
		});
	});

	describe("nodeInstrumenter on a luau project", () => {
		it("should instrument the source module and leave its spec alone", ({ expect }) => {
			expect.assertions(3);

			const { fileSystem, volume } = setupFilesystem({
				files: {
					"example.luau": [
						"local module = {}",
						"",
						"function module.greet(): string",
						'\treturn "hello"',
						"end",
						"",
						"return module",
						"",
					].join("\n"),
					"example.spec.luau": "return nil",
				},
			});

			const files = nodeInstrumenter({
				fileSystem,
				luauRoot: LUAU_ROOT,
				shadowDir: "/shadow",
			});
			const records = Object.values(files);

			expect(Object.keys(files)).toStrictEqual(["/luau-root/example.luau"]);
			expect(
				records.every((record) => volume.existsSync(record.instrumentedLuauPath)),
			).toBeTrue();
			expect(records.every((record) => volume.existsSync(record.coverageMapPath))).toBeTrue();
		});
	});

	describe("nodeInstrumenter on a generated file", () => {
		it("should count the TypeScript items the file was compiled from", ({ expect }) => {
			expect.assertions(3);

			const { run, volume } = instrumentGenerated(AUTHORED_FIXTURES.sloptor.authored);
			const record = run()["/luau-root/generated.luau"]!;
			const coverageMap = type({ authored: { statements: "object" } }).assert(
				JSON.parse(volume.readFileSync(record.coverageMapPath, "utf-8")),
			);

			expect(record).toMatchObject({ functionCount: 11, statementCount: 27 });
			expect(Object.keys(coverageMap.authored.statements)).toHaveLength(27);
			expect(volume.readFileSync(record.instrumentedLuauPath, "utf-8")).toContain(
				"__cov_s[1] += 1;",
			);
		});

		it("should time the authored plan in place of the Luau coverage pass", ({ expect }) => {
			expect.assertions(1);

			const phases: Array<string> = [];
			const collector = clockTimingCollector();
			const { run } = instrumentGenerated(AUTHORED_FIXTURES.sloptor.authored);
			run({
				...collector,
				profile: ((name, func) => {
					phases.push(name);
					return collector.profile(name, func);
				}) satisfies typeof collector.profile,
			});

			expect(phases.slice(2, 5)).toStrictEqual([
				"parse-ast",
				"plan-authored",
				"probe-insert",
			]);
		});

		it("should reject a file whose authored item has no emitted site", ({ expect }) => {
			expect.assertions(1);

			const { run } = instrumentGenerated(AUTHORED_FIXTURES.sloptor.erased);

			expect(run).toThrow(
				expect.objectContaining({
					name: "AuthoredCoverageError",
					issues: [
						{
							column: 8,
							construct: "VariableDeclarator",
							line: 2,
							path: "src/generated.ts",
							reason: "no emitted Luau statement starts it",
						},
					],
				}),
			);
		});
	});

	describe("instrumented luau syntax", () => {
		it("should emit parseable luau for an else body holding only a comment", ({ expect }) => {
			expect.assertions(2);

			const result = instrumentSource(
				[
					"local value = 1",
					"if value == 1 then",
					'\tprint("one")',
					"else",
					"\t-- // nothing to do here",
					"end",
					"",
				].join("\n"),
			);

			expect(result.parseFailure).toBeUndefined();
			expect(result.branchArmCounts).toStrictEqual([2]);
		});

		it("should emit parseable luau for an if/elseif chain ending in a comment-only else", ({
			expect,
		}) => {
			expect.assertions(2);

			const result = instrumentSource(
				[
					"local value = 1",
					"if value == 1 then",
					'\tprint("one")',
					"elseif value == 2 then",
					'\tprint("two")',
					"elseif value == 3 then",
					'\tprint("three")',
					"else",
					"\t-- // The remaining values are not valid",
					"end",
					"",
				].join("\n"),
			);

			expect(result.parseFailure).toBeUndefined();
			expect(result.branchArmCounts).toStrictEqual([4]);
		});

		it("should emit parseable luau for an else body with nothing in it", ({ expect }) => {
			expect.assertions(2);

			const result = instrumentSource(
				["local value = 1", "if value == 1 then", '\tprint("one")', "else", "end", ""].join(
					"\n",
				),
			);

			expect(result.parseFailure).toBeUndefined();
			expect(result.branchArmCounts).toStrictEqual([2]);
		});

		it("should emit parseable luau for empty function and loop bodies", ({ expect }) => {
			expect.assertions(1);

			const result = instrumentSource(
				[
					"local function noop()",
					"end",
					"while noop() do",
					"end",
					"for index = 1, 2 do",
					"end",
					"",
				].join("\n"),
			);

			expect(result.parseFailure).toBeUndefined();
		});

		it("should keep the arm counter inside an else body that has statements", ({ expect }) => {
			expect.assertions(4);

			const result = instrumentSource(
				[
					"local value = 1",
					"if value == 1 then",
					'\tprint("one")',
					"else",
					'\tprint("other")',
					"end",
					"",
				].join("\n"),
			);

			expect(result.parseFailure).toBeUndefined();
			expect(result.branchArmCounts).toStrictEqual([2]);
			expect(result.instrumented).toContain(
				'__cov_b[1][2] += 1; __cov_s[4] += 1; print("other")',
			);
			expect(result.instrumented).not.toContain("else __cov_b");
		});
	});
});
