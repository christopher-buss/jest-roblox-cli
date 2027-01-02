import { createMemoryFileSystem } from "@isentinel/dev-vitest-utils";

import { createHash } from "node:crypto";
import * as path from "node:path";
import process from "node:process";
import { describe, it } from "vitest";

import { posixPath } from "#test/helpers/posix-path.ts";
import type { CoverageOwnership, GeneratedFileOwnership } from "../config/config-types.ts";
import type { FileSystem } from "../file-system/file-system.ts";
import type { FileOriginResolver } from "./file-origin.ts";
import { CoverageOwnershipError, resolveConfiguredOrigins } from "./file-origin.ts";

const ROOT = posixPath(path.resolve("/project"));
const VOLUME_ROOT = "/project";
const SOURCE = "export function add(a: number, b: number) {\n\treturn a + b;\n}\n";
const LUAU = "local function add(a, b)\n\treturn a + b\nend\nreturn { add = add }\n";

interface ResolveOptions {
	files?: Record<string, string>;
	include?: Array<string>;
	rootDir?: string;
}

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function sourceMapText(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		file: "add.luau",
		mappings: "AAAA",
		sources: ["../src/add.ts"],
		sourcesContent: [SOURCE],
		version: 3,
		...overrides,
	});
}

function generatedEntry(
	overrides: Partial<GeneratedFileOwnership> = {},
	mapText = sourceMapText(),
): GeneratedFileOwnership {
	return {
		origin: "generated",
		path: "out/add.luau",
		sha256: sha256(LUAU),
		source: { path: "src/add.ts", sha256: sha256(SOURCE) },
		sourceMap: { path: "out/add.luau.map", sha256: sha256(mapText) },
		...overrides,
	};
}

function createProject(
	files: Record<string, string> = {},
): ReturnType<typeof createMemoryFileSystem> {
	return createMemoryFileSystem({
		[`${VOLUME_ROOT}/out/add.luau.map`]: sourceMapText(),
		[`${VOLUME_ROOT}/out/add.luau`]: LUAU,
		[`${VOLUME_ROOT}/out/native.luau.map`]: sourceMapText(),
		[`${VOLUME_ROOT}/out/native.luau`]: "return 1\n",
		[`${VOLUME_ROOT}/src/add.ts`]: SOURCE,
		...files,
	});
}

function resolveWith(
	declaration: CoverageOwnership,
	{
		fileSystem,
		include = [],
		rootDir: rootDirectory = ROOT,
	}: ResolveOptions & { fileSystem: FileSystem },
): FileOriginResolver {
	const settings = {
		coverageOwnership: declaration,
		ignore: [],
		include,
		rootDir: rootDirectory,
	};
	return resolveConfiguredOrigins(settings, fileSystem)!;
}

function resolve(declaration: CoverageOwnership, options: ResolveOptions = {}): FileOriginResolver {
	return resolveWith(declaration, {
		...options,
		fileSystem: createProject(options.files).fileSystem,
	});
}

function rejection(
	declaration: CoverageOwnership,
	options: ResolveOptions = {},
): CoverageOwnershipError {
	try {
		resolve(declaration, options);
	} catch (err) {
		if (err instanceof CoverageOwnershipError) {
			return err;
		}

		throw err;
	}

	throw new Error("expected the declaration to be rejected");
}

describe(resolveConfiguredOrigins, () => {
	it("should keep a declared native file native even with a valid map beside it", ({
		expect,
	}) => {
		expect.assertions(1);

		const origins = resolve({
			complete: false,
			files: [{ origin: "native", path: "out/native.luau" }],
		});

		expect(origins.originOf(`${ROOT}/out/native.luau`)).toStrictEqual({ kind: "native" });
	});

	it("should infer native ownership of an unlisted file only from a complete inventory", ({
		expect,
	}) => {
		expect.assertions(2);

		const partial = resolve({ complete: false, files: [] });
		const complete = resolve({ complete: true, files: [] });

		expect(partial.originOf(`${ROOT}/out/native.luau`)).toBeUndefined();
		expect(complete.originOf(`${ROOT}/out/native.luau`)).toStrictEqual({ kind: "native" });
	});

	it("should bind a generated file to its declared source and map", ({ expect }) => {
		expect.assertions(1);

		const origins = resolve({ complete: true, files: [generatedEntry()] });

		expect(origins.originOf(`${ROOT}/out/add.luau`)).toStrictEqual({
			kind: "generated",
			sourceHash: sha256(SOURCE),
			sourceMapHash: sha256(sourceMapText()),
			sourceMapPath: `${ROOT}/out/add.luau.map`,
			sourcePath: `${ROOT}/src/add.ts`,
		});
	});

	it("should give the source a generated file declares as the declaration spells it", ({
		expect,
	}) => {
		expect.assertions(3);

		const origins = resolve({
			complete: true,
			files: [generatedEntry(), { origin: "native", path: "out/native.luau" }],
		});

		expect(origins.declaredSourceOf(`${ROOT}/out/add.luau`)).toBe("src/add.ts");
		expect(origins.declaredSourceOf(`${ROOT}/out/native.luau`)).toBeUndefined();
		expect(origins.declaredSourceOf(`${ROOT}/out/missing.luau`)).toBeUndefined();
	});

	it("should spell generated paths relative to the working directory like a relative key", ({
		expect,
	}) => {
		expect.assertions(1);

		const cwd = posixPath(process.cwd());
		const volumeCwd = cwd.replace(/^[A-Z]:/, "");
		const { fileSystem } = createMemoryFileSystem({
			[`${volumeCwd}/out/add.luau.map`]: sourceMapText(),
			[`${volumeCwd}/out/add.luau`]: LUAU,
			[`${volumeCwd}/src/add.ts`]: SOURCE,
		});
		const origins = resolveWith(
			{ complete: true, files: [generatedEntry()] },
			{ fileSystem, rootDir: cwd },
		);

		expect(origins.originOf("out/add.luau")).toMatchObject({
			sourceMapPath: "out/add.luau.map",
			sourcePath: "src/add.ts",
		});
	});

	it.for([
		{
			name: "Luau bytes",
			files: { [`${VOLUME_ROOT}/out/add.luau`]: "return nil\n" },
			reason: "stale Luau file: its bytes differ from the build",
		},
		{
			name: "source bytes",
			files: { [`${VOLUME_ROOT}/src/add.ts`]: "export {};\n" },
			reason: "stale source: its bytes differ from the build",
		},
		{
			name: "map bytes",
			files: { [`${VOLUME_ROOT}/out/add.luau.map`]: sourceMapText({ mappings: "" }) },
			reason: "stale source map: its bytes differ from the build",
		},
	])(
		"should reject a generated file whose $name changed since the build",
		({ files, reason }, { expect }) => {
			expect.assertions(1);

			const error = rejection({ complete: true, files: [generatedEntry()] }, { files });

			expect(error.issues).toStrictEqual([{ path: "out/add.luau", reason }]);
		},
	);

	it("should spell a Luau file relative to rootDir", ({ expect }) => {
		expect.assertions(1);

		const origins = resolve({ complete: false, files: [] });

		expect(origins.relativePath(`${ROOT}/out/native.luau`)).toBe("out/native.luau");
	});

	it("should reject a declaration that carries the issues its producer found", ({ expect }) => {
		expect.assertions(1);

		const issue = { path: "out/build.tsbuildinfo", reason: "not a version 3 build record" };
		const error = rejection({ complete: false, files: [], issues: [issue] });

		expect(error.issues).toStrictEqual([issue]);
	});

	it("should name the error and list each rejected file on its own line", ({ expect }) => {
		expect.assertions(2);

		const error = rejection({
			complete: false,
			files: [],
			issues: [
				{ path: "out/a.tsbuildinfo", reason: "first" },
				{ path: "out/b.tsbuildinfo", reason: "second" },
			],
		});

		expect(error.name).toBe("CoverageOwnershipError");
		expect(error.message).toBe(
			"coverageOwnership rejected 2 file(s):\n  out/a.tsbuildinfo: first\n  out/b.tsbuildinfo: second",
		);
	});

	it("should reject a generated file whose source is missing", ({ expect }) => {
		expect.assertions(1);

		const error = rejection({
			complete: true,
			files: [generatedEntry({ source: { path: "src/gone.ts", sha256: sha256(SOURCE) } })],
		});

		expect(error.issues).toStrictEqual([
			{ path: "out/add.luau", reason: "missing source src/gone.ts" },
		]);
	});

	it.for([
		{ map: "{ not json", reason: "unsupported source map: not JSON" },
		{ map: "[]", reason: "unsupported source map: not an object" },
		{ map: sourceMapText({ version: 2 }), reason: "unsupported source map: version is not 3" },
		{
			map: sourceMapText({ sources: ["../src/add.ts", "../src/other.ts"] }),
			reason: "unsupported source map: it must name exactly one source",
		},
		{
			map: sourceMapText({ sources: [7] }),
			reason: "unsupported source map: it must name exactly one source",
		},
		{
			map: sourceMapText({ sources: "../src/add.ts" }),
			reason: "unsupported source map: it must name exactly one source",
		},
		{
			map: sourceMapText({ sources: ["../src/other.ts"] }),
			reason: `conflicting source map: it names ${ROOT}/src/other.ts, not the declared source`,
		},
		{
			map: sourceMapText({ sourcesContent: ["export {};\n"] }),
			reason: "stale source map: its embedded source differs from the source",
		},
	])("should reject the evidence of map $map", ({ map, reason }, { expect }) => {
		expect.assertions(1);

		const error = rejection(
			{ complete: true, files: [generatedEntry({}, map)] },
			{ files: { [`${VOLUME_ROOT}/out/add.luau.map`]: map } },
		);

		expect(error.issues).toStrictEqual([{ path: "out/add.luau", reason }]);
	});

	it.for([
		{ sourcesContent: undefined },
		{ sourcesContent: "inline" },
		{ sourcesContent: [null] },
	])("should accept a map without an embedded source %j", (overrides, { expect }) => {
		expect.assertions(1);

		const map = sourceMapText(overrides);
		const origins = resolve(
			{ complete: true, files: [generatedEntry({}, map)] },
			{ files: { [`${VOLUME_ROOT}/out/add.luau.map`]: map } },
		);

		expect(origins.originOf(`${ROOT}/out/add.luau`)!.kind).toBe("generated");
	});

	it("should resolve a map source under its sourceRoot", ({ expect }) => {
		expect.assertions(1);

		const map = sourceMapText({ sourceRoot: "../src", sources: ["add.ts"] });
		const origins = resolve(
			{ complete: true, files: [generatedEntry({}, map)] },
			{ files: { [`${VOLUME_ROOT}/out/add.luau.map`]: map } },
		);

		expect(origins.originOf(`${ROOT}/out/add.luau`)!.kind).toBe("generated");
	});

	it("should reject a file declared twice", ({ expect }) => {
		expect.assertions(2);

		const error = rejection({
			complete: true,
			files: [generatedEntry(), { origin: "native", path: "out/add.luau" }],
		});

		expect(error.issues).toStrictEqual([
			{ path: "out/add.luau", reason: "declared more than once" },
		]);
		expect(error.message).toBe(
			"coverageOwnership rejected 1 file(s):\n  out/add.luau: declared more than once",
		);
	});

	it.for([
		"/out/add.luau",
		"./out/add.luau",
		"out\\add.luau",
		"../add.luau",
		".",
		"out//add.luau",
	])("should reject the non-canonical path %s", (candidate, { expect }) => {
		expect.assertions(1);

		const error = rejection({ complete: true, files: [{ origin: "native", path: candidate }] });

		expect(error.issues).toStrictEqual([
			{
				path: candidate,
				reason: `path "${candidate}" is not a normalized path inside rootDir`,
			},
		]);
	});

	it("should reject a generated file whose source path is not canonical", ({ expect }) => {
		expect.assertions(1);

		const error = rejection({
			complete: true,
			files: [generatedEntry({ source: { path: "../src/add.ts", sha256: sha256(SOURCE) } })],
		});

		expect(error.issues[0]!.reason).toBe(
			'path "../src/add.ts" is not a normalized path inside rootDir',
		);
	});

	it("should not check the evidence of a generated file coverage does not select", ({
		expect,
	}) => {
		expect.assertions(1);

		const origins = resolve(
			{ complete: true, files: [generatedEntry()] },
			{
				files: { [`${VOLUME_ROOT}/out/add.luau`]: "return nil\n" },
				include: ["lib/**/*.ts"],
			},
		);

		expect(origins.originOf(`${ROOT}/out/add.luau`)!.kind).toBe("generated");
	});

	it("should not check the evidence of a generated test file", ({ expect }) => {
		expect.assertions(1);

		const origins = resolve({
			complete: true,
			files: [generatedEntry({ path: "out/add.spec.luau", sha256: sha256("stale") })],
		});

		expect(origins.originOf(`${ROOT}/out/add.spec.luau`)!.kind).toBe("generated");
	});

	it("should rethrow a read failure that is not a missing file", ({ expect }) => {
		expect.assertions(1);

		const { fileSystem } = createProject();
		const failing = {
			...fileSystem,
			readFileSync: () => {
				throw new Error("EACCES");
			},
		};

		expect(() => {
			resolveWith({ complete: true, files: [generatedEntry()] }, { fileSystem: failing });
		}).toThrow("EACCES");
	});

	it("should resolve nothing without a declaration", ({ expect }) => {
		expect.assertions(1);

		expect(
			resolveConfiguredOrigins(
				{ ignore: [], include: undefined, rootDir: ROOT },
				createProject().fileSystem,
			),
		).toBeUndefined();
	});

	function settleStale(include: Array<string>, ignore: Array<string> = []): () => unknown {
		const { fileSystem, volume } = createProject();
		volume.writeFileSync(`${VOLUME_ROOT}/out/add.luau`, "return nil\n");
		return () => {
			return resolveConfiguredOrigins(
				{
					coverageOwnership: { complete: true, files: [generatedEntry()] },
					ignore,
					include,
					rootDir: ROOT,
				},
				fileSystem,
			);
		};
	}

	it.for([[], ["src/**/*.ts"]])(
		"should check a selected generated file under include %j",
		(include, { expect }) => {
			expect.assertions(1);

			expect(settleStale(include)).toThrow(CoverageOwnershipError);
		},
	);

	it("should check every generated file under an empty include, even an ignored one", ({
		expect,
	}) => {
		expect.assertions(1);

		expect(settleStale([], ["src/**"])).toThrow(CoverageOwnershipError);
	});

	it("should skip the checks of a generated file outside the include globs", ({ expect }) => {
		expect.assertions(1);

		expect(settleStale(["lib/**/*.ts"])).not.toThrow();
	});
});
